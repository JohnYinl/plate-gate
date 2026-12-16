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
  const ctx=vm.createContext({chrome,crypto:globalThis.crypto,URL,AbortController,navigator:{languages:['en-US'],language:'en-US',userAgent:'test',platform:'Win32'},console:{log(){},warn(){},error(){},info(){}},setInterval:()=>1,clearInterval(){},setTimeout,clearTimeout,fetch:async()=>{throw Error('network disabled in regression');}});
  // Isolate only the final startup invocation; all functions/listeners execute unchanged.
  assert.ok(source.trimEnd().endsWith('initializeExtension();'));
  require('./module-fixture.cjs').load(ctx,'background.js');
  const run = code => vm.runInContext(code,ctx);
  const settle = async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));};
  return {tabs,local,session,events,calls,attached,run,settle,chrome,set failReload(v){failReload=v;},reloads:()=>calls.filter(c=>c[0]==='reload'),async update(change){Object.assign(tabs.get(1),change);events.updated(1,change,{...tabs.get(1)});await settle();}};
}

module.exports={harness};
