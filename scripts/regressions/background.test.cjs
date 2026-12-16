const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(process.env.IPGEO_BACKGROUND || path.join(__dirname, '../../src/background.js'), 'utf8');
function harness(session = {}) {
  const tabs = new Map([[1, {id:1, url:'https://example.com/a', status:'complete'}]]);
  // 继承测试显式验证原生路径；新默认 JS 路径由 timezone-v250 测试单独验证。
  const local = {webRtcConfig:{globalMode:'strict'},extensionEnabled:true,timezoneConfig:{enabled:true,mode:'auto',timezone:'',nativeEnhancement:true}};
  let policy=null; const events = {}, calls = [], attached = new Set();
  let failReload = false;
  const event = name => ({addListener(fn) {events[name] = fn;}});
  const dual = fn => (...args) => {const cb = typeof args.at(-1)==='function' ? args.pop() : null; try {const v=fn(...args); if(cb) {cb(v); return;} return Promise.resolve(v);} catch(e) {if(cb) {chrome.runtime.lastError={message:e.message}; cb(); chrome.runtime.lastError=null;return;} return Promise.reject(e);}};
  const storage = data => ({get:dual(keys => structuredClone(Object.fromEntries((Array.isArray(keys)?keys:typeof keys==='string'?[keys]:Object.keys(data)).filter(k=>k in data).map(k=>[k,data[k]])))), set:dual(v=>Object.assign(data,structuredClone(v)))});
  const noop = dual(()=>{});
  const chrome = {
    runtime:{getManifest:()=>JSON.parse(fs.readFileSync(path.join(__dirname,'../../src/manifest.json'),'utf8')),lastError:null,onInstalled:event('installed'),onStartup:event('startup'),onMessage:event('message')},
    storage:{local:storage(local),session:storage(session)},
    webNavigation:{onBeforeNavigate:event('beforeNavigate')},
    tabs:{get:dual(id=>{if(!tabs.has(id))throw Error('No tab');return {...tabs.get(id)};}),query:dual(()=>[...tabs.values()]),reload:dual(id=>{if(failReload)throw Error('reload failed'); calls.push(['reload',id,tabs.get(id).url]);}),onCreated:event('created'),onUpdated:event('updated'),onActivated:event('activated'),onRemoved:event('removed')},
    debugger:{onEvent:event('debugEvent'),onDetach:event('detach'),getTargets:dual(()=>[...attached].map(id=>({tabId:id,id:String(id),type:'page',attached:true,url:tabs.get(id)?.url}))),attach:dual(s=>{attached.add(s.tabId);calls.push(['attach',s.tabId]);}),detach:dual(s=>attached.delete(s.tabId)),sendCommand:dual((s,m,p)=>{if(!attached.has(s.tabId))throw Error('not attached');if(m==='Runtime.evaluate')return {result:{value:p.expression==='location.href'?(tabs.get(s.tabId).pendingUrl||tabs.get(s.tabId).url):null}};return {};})},
    scripting:{unregisterContentScripts:noop,executeScript:dual(()=>[])},
    declarativeNetRequest:{updateDynamicRules:noop,updateSessionRules:noop},
    privacy:{network:{webRTCIPHandlingPolicy:{get:dual(()=>({value:policy||'default',levelOfControl:policy?'controlled_by_this_extension':'controllable_by_this_extension'})),clear:dual(()=>{policy=null}),set:dual(o=>{policy=o.value}),accept:(o,cb)=>{policy=o.value;cb()}}}},
    alarms:{create:(...a)=>calls.push(['alarm',...a]),onAlarm:event('alarm')},notifications:{create:noop}
  };
  const ctx=vm.createContext({chrome,URL,AbortController,navigator:{languages:['en-US'],language:'en-US',userAgent:'test',platform:'Win32'},console:{log(){},warn(){},error(){},info(){}},setInterval:()=>1,clearInterval(){},setTimeout,clearTimeout,fetch:async()=>{throw Error('network disabled in regression');}});
  // Isolate only the final startup invocation; all functions/listeners execute unchanged.
  assert.ok(source.trimEnd().endsWith('initializeExtension();'));
  require('./module-fixture.cjs').load(ctx,'background.js');
  const run = code => vm.runInContext(code,ctx);
  const settle = async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));};
  return {tabs,local,session,events,calls,attached,run,settle,chrome,set failReload(v){failReload=v;},reloads:()=>calls.filter(c=>c[0]==='reload'),async update(change){Object.assign(tabs.get(1),change);events.updated(1,change,{...tabs.get(1)});await settle();}};
}
test('about:blank with pending public URL must never reload transitional document',async()=>{
  const h=harness();h.tabs.set(1,{id:1,url:'about:blank',pendingUrl:'https://example.com/a',status:'loading'});
  await h.run("ensureDebuggerAttached(1,{url:'https://example.com/a',reloadOnAttach:true})");
  assert.equal(h.reloads().length,0);
});
test('loading first attach defers exactly one necessary reload until complete',async()=>{
  const h=harness();h.tabs.get(1).status='loading';
  await h.run("ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})");
  assert.equal(h.reloads().length,0);
  assert.equal(h.run('reloadPendingTabs.has(1)'),false,'rejected safe reload releases fuse');
  await h.update({status:'complete'});
  assert.equal(h.reloads().length,1,'complete must not blindly mark an unprotected page ready');
  await h.update({status:'loading'});await h.update({status:'complete'});
  await h.run("ensureDebuggerAttached(1,{reloadOnAttach:true})");
  assert.equal(h.reloads().length,1);
});
test('all other reload entry points reject loading documents',async()=>{
  for(const entry of ['refresh','detach','manual','nativeComplete']) {
    const h=harness();h.tabs.get(1).status='loading';h.attached.add(1);h.run('attachedTabIds.add(1)');
    if(entry==='refresh')await h.run('refreshDebuggerEnvironment({reload:true})');
    if(entry==='detach'){h.local.excludedDomains=['example.com'];await h.run("reconcileTabEnvironment(1,'https://example.com/a',{reloadOnDetach:true})");}
    if(entry==='manual')await new Promise(resolve=>h.events.message({action:'attachEnvironmentTab',tabId:1},{},resolve));
    if(entry==='nativeComplete'){h.run("pendingNativeReloadTabs.set(1,'https://example.com/a')");h.tabs.get(1).pendingUrl='https://elsewhere.com/';h.events.updated(1,{status:'complete'},{...h.tabs.get(1),status:'complete'});await h.settle();}
    assert.equal(h.reloads().length,0,entry);
  }
});
test('deferred spoof reload is cancelled by navigation, exclusion, removal or disable',async()=>{
  for(const action of ['navigation','exclusion','removal','disable']) {
    const h=harness();h.tabs.get(1).status='loading';await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');
    if(action==='navigation')await h.update({status:'loading',url:'https://other.example/b'});
    if(action==='exclusion'){h.local.excludedDomains=['example.com'];await h.run("reconcileTabEnvironment(1,'https://example.com/a',{reloadOnDetach:false})");}
    if(action==='removal'){h.tabs.delete(1);h.events.removed(1);await h.settle();}
    if(action==='disable')await h.run('setExtensionEnabled(false)');
    assert.equal(h.run('pendingSpoofReloadTabs.has(1)'),false,action+' clears deferred intent');
    if(action!=='removal')await h.update({status:'complete'});
    assert.equal(h.reloads().length,0,action);
  }
});
test('stale expected URL is dropped even without navigation event',async()=>{
 const h=harness();h.tabs.get(1).status='loading';await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');
 h.tabs.get(1).url='https://unrelated.example/';await h.update({status:'complete'});
 assert.equal(h.reloads().length,0);assert.equal(h.run('pendingSpoofReloadTabs.has(1)'),false);
});
test('safe reload observes exclusion or disable during asynchronous tab lookup',async()=>{
 for(const action of ['disable','exclusion']) {
  const h=harness();const original=h.chrome.tabs.get;let unblock;
  h.chrome.tabs.get=id=>new Promise(resolve=>{unblock=async()=>{h.chrome.tabs.get=original;resolve(await original(id));};});
  const task=h.run("requestSpoofReload(1,'https://example.com/a')");await h.settle();
  if(action==='disable')h.local.extensionEnabled=false;else h.local.excludedDomains=['example.com'];
  await unblock();await task;assert.equal(h.reloads().length,0,action);
 }
});
test('initialization and rapid disable/enable transitions serialize without losing init-once guard',async()=>{
 const h=harness();h.tabs.clear();const waiting=[];
 h.chrome.scripting.unregisterContentScripts=(options,cb)=>waiting.push(cb);
 const init=h.run('initializeExtension()');assert.equal(h.run('initializeExtension()'),init);
 await h.settle();const off=h.run('setExtensionEnabled(false)');const on=h.run('setExtensionEnabled(true)');await h.settle();
 assert.equal(waiting.length,1,'only initialization may enter runtime side effects');
 waiting.shift()();await init;await h.settle();assert.equal(waiting.length,1);
 waiting.shift()();assert.equal((await off).enabled,false);await h.settle();assert.equal(waiting.length,1);
 waiting.shift()();assert.equal((await on).enabled,true);
 assert.equal(h.run('initializeExtension()'),init,'completed initialization stays memoized');
});
test('disable then re-enable cancels a suspended old attach reload',async()=>{
 const h=harness();const original=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'&&!release){release=()=>original(s,m,p,cb);return;}return original(s,m,p,cb);};
 const attaching=h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');await h.settle();assert.equal(typeof release,'function');
 await h.run('setExtensionEnabled(false)');const enabling=h.run('setExtensionEnabled(true)');await h.settle();
 release();await attaching;await enabling;assert.equal(h.reloads().length,0,'old generation must not reload newly enabled document');
});
test('native deferred reload stays bound to excluded URL and is consumed once',async()=>{
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');h.local.excludedDomains=['example.com'];h.tabs.get(1).status='loading';
 await h.run("reconcileTabEnvironment(1,'https://example.com/a',{deferReloadOnDetach:true})");
 assert.equal(h.run('pendingNativeReloadTabs.get(1)'),'https://example.com/a');await h.update({status:'complete'});assert.equal(h.reloads().length,1);
 await h.update({status:'complete'});assert.equal(h.reloads().length,1);
});
test('reload error releases fuse and a later attempt can succeed',async()=>{
 const h=harness();h.failReload=true;await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');
 assert.equal(h.run('reloadPendingTabs.has(1)'),false);h.failReload=false;await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');assert.equal(h.reloads().length,1);
});
test('ready marker and user block survive fresh worker contexts',async()=>{
 const session={};const h=harness(session);await h.run("setSpoofReady(1,'https://example.com/a')");await h.run('setTabBlocked(2,true)');
 const restarted=harness(session);await restarted.run('ensureDebuggerAttached(1,{reloadOnAttach:true})');assert.equal(restarted.reloads().length,0);assert.equal(await restarted.run('isTabBlocked(2)'),true);
});
test('force geo update with unchanged location does not reload; alarms retain 30 minutes',async()=>{
 const h=harness();h.local.lastLocation={latitude:1,longitude:2,timezone:'UTC',country:'test'};h.attached.add(1);h.run('attachedTabIds.add(1)');
 h.run("fetch=async()=>({ok:true,json:async()=>({latitude:1,longitude:2,timezone:'UTC',country:'test'})})");
 await h.run('updateGeolocation(true)');assert.equal(h.reloads().length,0);
 h.events.installed();h.events.startup();await h.settle();assert.ok(h.calls.filter(c=>c[0]==='alarm').every(c=>c[2].periodInMinutes===30));
});
test('native detach rejected while loading still restores native page once complete',async()=>{
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');h.local.excludedDomains=['example.com'];h.tabs.get(1).status='loading';
 await h.run("reconcileTabEnvironment(1,'https://example.com/a',{reloadOnDetach:true})");await h.update({status:'complete'});assert.equal(h.reloads().length,1);
});
test('complete arriving during first attach does not prematurely consume its newly issued reload fuse',async()=>{
 const h=harness();h.tabs.get(1).status='loading';const original=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'&&!release){release=()=>original(s,m,p,cb);return;}return original(s,m,p,cb);};
 const attaching=h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');await h.settle();
 await h.update({status:'complete'});release();await attaching;await h.settle();
 assert.equal(h.reloads().length,1);assert.equal(h.run('reloadPendingTabs.has(1)'),true,'complete predates reload; cannot finish it');
 assert.equal(await h.run("hasSpoofReady(1,'https://example.com/a')"),false);
});
test('navigation during policy lookup is caught by a final committed-tab read',async()=>{
 const h=harness();const original=h.chrome.storage.local.get;
 h.chrome.storage.local.get=async keys=>{const data=await original(keys);if(Array.isArray(keys)&&keys.includes('siteScopeConfig'))h.tabs.get(1).url='https://later.example/';return data;};
 await h.run("requestSpoofReload(1,'https://example.com/a')");assert.equal(h.reloads().length,0);
});
test('wrong-target recovery still forces one reload even with ready marker',async()=>{
 const h=harness();await h.run("setSpoofReady(1,'https://example.com/a')");h.attached.add(1);h.run('attachedTabIds.add(1)');const original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Runtime.evaluate'&&p.expression==='location.href'){cb({result:{value:'https://wrong.example/'}});return;}return original(s,m,p,cb);};
 await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');assert.equal(h.reloads().length,1);assert.equal(h.calls.filter(c=>c[0]==='attach').length,1);
});
test('private/local URLs remain excluded and automatic attach does not reload a ready page',async()=>{
 const h=harness();for(const url of ['http://localhost/','http://127.0.0.1/','http://192.168.1.1/'])assert.equal(await h.run(`isTabUrlInSiteScope(${JSON.stringify(url)})`),false);
 await h.run("setSpoofReady(1,'https://example.com/a')");await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true})');
 assert.equal(h.reloads().length,0);
});
test('manual ready-page reattach safely forces one reload with concurrent fuse',async()=>{
 const h=harness();await h.run("setSpoofReady(1,'https://example.com/a')");await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true})');
 const manual=()=>new Promise(resolve=>h.events.message({action:'attachEnvironmentTab',tabId:1},{},resolve));
 await Promise.all([manual(),manual(),manual()]);assert.equal(h.reloads().length,1);
 await manual();assert.equal(h.reloads().length,1,'in-flight reload fuse deduplicates later click');
});
test('manual ready-page loading reattach defers one reload until complete',async()=>{
 const h=harness();await h.run("setSpoofReady(1,'https://example.com/a')");await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true})');h.tabs.get(1).status='loading';
 const manual=()=>new Promise(resolve=>h.events.message({action:'attachEnvironmentTab',tabId:1},{},resolve));
 await Promise.all([manual(),manual()]);assert.equal(h.reloads().length,0);
 await h.update({status:'complete'});assert.equal(h.reloads().length,1);
 await h.update({status:'complete'});assert.equal(h.reloads().length,1);
});
test('manual request joining an automatic ready-page attach retains force reload intent',async()=>{
 const h=harness();await h.run("setSpoofReady(1,'https://example.com/a')");const original=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'&&!release){release=()=>original(s,m,p,cb);return;}return original(s,m,p,cb);};
 const auto=h.run('ensureDebuggerAttached(1,{reloadOnAttach:true})');await h.settle();
 const manual=new Promise(resolve=>h.events.message({action:'attachEnvironmentTab',tabId:1},{},resolve));await h.settle();release();await auto;await manual;
 assert.equal(h.reloads().length,1);
});
test('transition queue continues after a failed transition',async()=>{
 const h=harness();h.tabs.clear();const original=h.chrome.storage.local.set;let fail=true;
 h.chrome.storage.local.set=async data=>{if(fail){fail=false;throw Error('storage write failed');}return original(data);};
 await assert.rejects(h.run('setExtensionEnabled(false)'),/storage write failed/);assert.equal((await h.run('setExtensionEnabled(true)')).enabled,true);
});
test('excluded navigation completes before asynchronous detach: native reload is not lost',async()=>{
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');h.local.excludedDomains=['example.com'];h.tabs.get(1).status='loading';
 const original=h.chrome.debugger.detach;let release;
 h.chrome.debugger.detach=(s,cb)=>{release=()=>original(s,cb);};
 const task=h.run("reconcileTabEnvironment(1,'https://example.com/a',{deferReloadOnDetach:true})");await h.settle();assert.equal(typeof release,'function');
 await h.update({status:'complete'});assert.equal(h.reloads().length,0);release();await task;await h.settle();
 assert.equal(h.reloads().length,1);await h.update({status:'complete'});assert.equal(h.reloads().length,1);
});
test('same-URL loading during first configuration cannot fabricate readiness',async()=>{
 const h=harness();const original=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'&&!release){release=()=>original(s,m,p,cb);return;}return original(s,m,p,cb);};
 const task=h.run('ensureDebuggerAttached(1,{reloadOnAttach:true,forceReload:true})');await h.settle();assert.equal(typeof release,'function');
 await h.update({status:'loading',url:'https://example.com/a'});
 assert.equal(await h.run("hasSpoofReady(1,'https://example.com/a')"),false);
 release();await task;await h.settle();assert.equal(h.reloads().length,0);
 await h.update({status:'complete'});assert.equal(h.reloads().length,1);
 await h.update({status:'complete'});assert.equal(h.reloads().length,1);
});
test('configured attached session ordinary navigation does not reload',async()=>{
 const h=harness();await h.run("setSpoofReady(1,'https://example.com/a')");await h.run('ensureDebuggerAttached(1,{reloadOnAttach:true})');
 await h.update({status:'loading',url:'https://other.example/b'});await h.update({status:'complete'});
 assert.equal(h.reloads().length,0);assert.equal(await h.run("hasSpoofReady(1,'https://other.example/b')"),false);
});
module.exports={harness};
