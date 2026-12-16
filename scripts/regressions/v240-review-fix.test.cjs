const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const {uiHarness}=require('./ui-harness.cjs');
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
test('240 B1b first tabId attachment requires exact live document and current scope before Emulation',async()=>{
 for(const kind of ['same-host-old-document','excluded-target','unknown-target','late-pending','late-exclusion']){
  const h=harness();h.tabs.get(1).status='loading';
  let actual=kind==='same-host-old-document'?'https://example.com/old':kind==='excluded-target'?'https://excluded.example/old':kind==='unknown-target'?'':h.tabs.get(1).url;
  h.local.excludedDomains=['excluded.example'];const commands=documentWire(h,()=>actual);
  if(kind.startsWith('late-')){
   const get=h.chrome.storage.local.get;let changed=false;
   h.chrome.storage.local.get=async keys=>{const d=await get(keys);if(!changed&&Array.isArray(keys)&&keys.includes('languageConfig')){changed=true;if(kind==='late-pending')h.tabs.get(1).pendingUrl='https://example.com/new';else h.local.excludedDomains=['example.com'];}return d;};
  }
  h.events.created({...h.tabs.get(1)});await h.settle();
  assert.equal(commands.some(c=>c.m.startsWith('Emulation.')),false,kind+' must not configure an unverified or out-of-scope document');
  assert.equal(h.run('attachmentOwners.get(1)?.configured===true'),false,kind);
  assert.equal(h.reloads().length,0,kind);
 }
});
test('240 B2a detached old owner cannot certify return navigation while a new native attach is pending',async()=>{
 const h=harness();documentWire(h);await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 const oldOwner=h.run('attachmentOwners.get(1)');assert.equal(oldOwner.configured,true);
 await h.update({url:'chrome://settings/',status:'loading'});assert.equal(h.attached.has(1),false);
 const attach=h.chrome.debugger.attach;let release;
 h.chrome.debugger.attach=(t,v,cb)=>{release=()=>attach(t,v,cb);};
 h.tabs.set(1,{id:1,url:'https://example.com/return',status:'loading'});
 h.events.beforeNavigate({tabId:1,frameId:0,url:h.tabs.get(1).url});await h.settle();assert.equal(typeof release,'function');
 await h.update({status:'complete'});
 assert.equal(h.attached.has(1),false);
 assert.equal(await h.run('hasSpoofReady(1,"https://example.com/return")'),false,'native false must not be represented by stale owner proof');
 release();await h.settle();
 assert.equal((await wire(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state.firstLoad.state,'unconfirmed');
 assert.equal(h.reloads().length,0);
});
test('240 B2b navigation proof must verify the still-live exact root session before publishing readiness',async()=>{
 for(const kind of ['silent-detach','wrong-same-host-target']){
  const h=harness();let actual=h.tabs.get(1).url;documentWire(h,()=>actual);
  await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
  if(kind==='silent-detach')h.attached.delete(1);
  const send=h.chrome.debugger.sendCommand;let releaseCheck,held=false;
  h.chrome.debugger.sendCommand=(t,m,p,cb)=>{if(m==='Runtime.evaluate'&&p.expression==='location.href'&&!held){held=true;releaseCheck=()=>send(t,m,p,cb);return;}return send(t,m,p,cb);};
  const attach=h.chrome.debugger.attach;let release;
  h.chrome.debugger.attach=(t,v,cb)=>{release=()=>attach(t,v,cb);};
  h.tabs.set(1,{id:1,url:'https://example.com/next',status:'loading'});
  h.events.beforeNavigate({tabId:1,frameId:0,url:h.tabs.get(1).url});await h.settle();
  assert.equal(typeof releaseCheck,'function');
  assert.equal(await h.run('hasSpoofReady(1,"https://example.com/next")'),false,kind+' cannot publish controlled before the late native read');
  releaseCheck();await h.settle();assert.equal(typeof release,'function');
  actual=h.tabs.get(1).url;release();await h.settle();await h.update({status:'complete'});
  assert.equal((await wire(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state.firstLoad.state,'unconfirmed');
  assert.equal(h.reloads().length,0);
 }
});
test('240 B2c native detach during configuration revokes late owner proof without deleting direct cleanup debt',async()=>{
 for(const reason of ['canceled_by_user','connection_lost','removed']){
  const h=harness();documentWire(h);
  const send=h.chrome.debugger.sendCommand;let release;
  h.chrome.debugger.sendCommand=(t,m,p,cb)=>{if(m==='Emulation.clearGeolocationOverride'&&!release){send(t,m,p,result=>{release=()=>cb(result);});return;}return send(t,m,p,cb);};
  h.events.created({...h.tabs.get(1)});await h.settle();assert.equal(typeof release,'function');
  const owner=h.run('attachmentOwners.get(1)');
  h.run('directWorkerOwners.set("retained-debt",{tabId:1,cancelled:true,terminalEvidence:true,cleanupError:{message:"native cleanup refused"}})');
  const debt=h.run('directWorkerOwners.get("retained-debt")');
  h.attached.delete(1);
  if(reason==='removed'){h.tabs.delete(1);h.events.removed(1);}else h.events.detach({tabId:1},reason);
  await h.settle();release();await h.settle();
  assert.equal(owner.configured===true,false,reason+' must invalidate the late successful CDP reply');
  assert.equal(h.run('directWorkerOwners.get("retained-debt")'),debt,'root proof invalidation must not erase independent native debt');
  assert.equal(await h.run('hasSpoofReady(1,"https://example.com/a")'),false);
  assert.equal(h.reloads().length,0);
 }
});
test('240 B2d complete cannot renew readiness after native session loss or an unconfigured wrong target reload',async()=>{
 for(const kind of ['native-loss','unconfigured-reload']){
  const h=harness();let actual=h.tabs.get(1).url;documentWire(h,()=>actual);
  if(kind==='native-loss'){
   await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
   actual='https://example.com/next';
   await h.update({url:actual,status:'loading'});
   assert.equal(await h.run('hasSpoofReady(1,"https://example.com/next")'),true);
   h.attached.delete(1);
  }else{
   actual='https://example.com/stale-target';
   await h.run('ensureDebuggerAttached(1,{forceReload:true})');assert.equal(h.reloads().length,1);
   actual=h.tabs.get(1).url;
  }
  await h.update({status:'complete'});
  assert.equal((await wire(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state.firstLoad.state,'unconfirmed',kind);
 }
});
test('240 B3a worker-only import explicit open-tabs authorization performs one safe application through the real UI',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 const doc=(await wire(h,{op:'export'})).document;doc.config.workerConfig.sharedWorkerEnabled=true;
 e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');await e('preview-import').fire('click');
 e('import-worker').checked=true;await e('import-worker').fire('change');
 e('import-open-tabs').checked=true;await e('import-open-tabs').fire('change');
 await e('confirm-import').fire('click');await h.settle();
 assert.equal(h.local.workerConfig.sharedWorkerEnabled,true);assert.equal(h.local.configRevision,1);
 assert.equal(h.reloads().length,1,'explicit apply is a consumer independently of page-field differences');
 assert.equal(h.local.pendingApplication,null);
 await h.update({status:'complete'});assert.equal(h.reloads().length,1);
});
test('240 B3 safeguards worker-only save without authorization preserves existing page pending and never reloads',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 h.local.pendingApplication={revision:0,state:'saved',reason:'existing-page-intent'};
 h.session.pendingConfigTabs=[[1,h.tabs.get(1).url]];
 const c=await wire(h,{op:'snapshot'});c.config.workerConfig.sharedWorkerEnabled=true;
 const r=await wire(h,{op:'commit',revision:c.revision,config:c.config,workerConfirmed:true,applyOpenTabs:false});
 assert.equal(r.status,'ok');assert.equal(h.reloads().length,0);assert.equal(h.local.pendingApplication.reason,'existing-page-intent');
 assert.deepEqual(h.session.pendingConfigTabs,[[1,h.tabs.get(1).url]]);
});
test('240 B3 safeguards failed authorized worker import retains pending and the real UI apply retry is reachable',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 const doc=(await wire(h,{op:'export'})).document;doc.config.workerConfig.sharedWorkerEnabled=true;
 e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');await e('preview-import').fire('click');
 e('import-worker').checked=true;await e('import-worker').fire('change');e('import-open-tabs').checked=true;await e('import-open-tabs').fire('change');
 h.failReload=true;await e('confirm-import').fire('click');await h.settle();
 assert.equal(h.local.workerConfig.sharedWorkerEnabled,true);assert.equal(h.local.configRevision,1);
 assert.equal(h.local.pendingApplication.state,'error');assert.equal(h.reloads().length,0);assert.equal(e('apply-pending').disabled,false);
 assert.equal(h.session.applicationReport.rows[0].reason,'RELOAD_FAILED');
 h.failReload=false;await e('apply-pending').fire('click');await h.settle();
 assert.equal(h.reloads().length,1);assert.equal(h.local.pendingApplication,null);
});
test('240 B3 safeguards authorized worker import uses deferred exact URL and preserves other page restoration intent',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 h.tabs.set(2,{id:2,url:'https://excluded.example/old',status:'loading'});h.local.excludedDomains=['excluded.example'];
 h.session.pendingConfigTabs=[[2,h.tabs.get(2).url]];h.local.pendingApplication={revision:0,state:'saved',reason:'old-native-restore'};
 h.tabs.get(1).status='loading';
 const c=await wire(h,{op:'snapshot'});c.config.workerConfig.sharedWorkerEnabled=true;
 assert.equal((await wire(h,{op:'commit',revision:c.revision,config:c.config,workerConfirmed:true,applyOpenTabs:true})).status,'ok');
 assert.equal(h.reloads().length,0);
 assert.equal(h.run('pendingSpoofReloadTabs.get(1)'),h.tabs.get(1).url);
 assert.equal(h.run('pendingNativeReloadTabs.get(2)'),h.tabs.get(2).url);
 await h.update({status:'complete'});assert.equal(h.reloads().length,1);
 assert.ok(h.session.pendingConfigTabs.some(([id,url])=>id===2&&url===h.tabs.get(2).url));
 h.tabs.get(2).status='complete';h.events.updated(2,{status:'complete'},{...h.tabs.get(2)});await h.settle();
 assert.equal(h.reloads().length,2);assert.equal(h.reloads()[1][1],2);
 await h.update({status:'complete'});assert.equal(h.reloads().length,2);
});
test('240 B3 safeguards disabled import saves authorization as pending without claiming application',async()=>{
 const h=harness();h.local.extensionEnabled=false;
 const c=await wire(h,{op:'snapshot'});c.config.workerConfig.sharedWorkerEnabled=true;
 const r=await wire(h,{op:'commit',revision:c.revision,config:c.config,workerConfirmed:true,applyOpenTabs:true});
 assert.equal(r.status,'ok');assert.equal(h.local.workerConfig.sharedWorkerEnabled,true);
 assert.equal(h.reloads().length,0);assert.equal(h.attached.size,0);assert.ok(h.local.pendingApplication);
 assert.equal(h.local.workerApplication.state,'inactive');assert.equal(h.session.applicationReport.rows[0].reason,'EXTENSION_DISABLED');
});
test('240 B3 safeguards metadata-only explicit application uses the same consumer without broadening save-only behavior',async()=>{
 for(const applyOpenTabs of [false,true]){
  const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
  const c=await wire(h,{op:'snapshot'});c.config.locationPresets.push({name:'Only metadata',latitude:1,longitude:2,timezone:'UTC'});
  assert.equal((await wire(h,{op:'commit',revision:c.revision,config:c.config,applyOpenTabs})).status,'ok');
  assert.equal(h.reloads().length,applyOpenTabs?1:0);
 }
});
test('240 B2 safeguards late proof policy read cannot survive exclusion disable or native cancellation',async()=>{
 for(const action of ['exclude','disable','cancel']){
  const h=harness();documentWire(h);await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
  const get=h.chrome.storage.local.get;let release,held=false;
  h.chrome.storage.local.get=async keys=>{const data=await get(keys);if(!held&&Array.isArray(keys)&&keys.length===2&&keys.includes('siteScopeConfig')){held=true;return new Promise(resolve=>release=()=>resolve(data));}return data;};
  h.tabs.set(1,{id:1,url:'https://example.com/next',status:'loading'});
  h.events.beforeNavigate({tabId:1,frameId:0,url:h.tabs.get(1).url});await h.settle();assert.equal(typeof release,'function');
  if(action==='cancel'){h.attached.delete(1);h.events.detach({tabId:1},'canceled_by_user');}
  else if(action==='disable')assert.equal((await wire(h,{op:'enable',revision:0,enabled:false})).status,'ok');
  else{const c=await wire(h,{op:'snapshot'});c.config.excludedDomains=['example.com'];c.config.siteScopeConfig.excludedDomains=['example.com'];assert.equal((await wire(h,{op:'commit',revision:c.revision,config:c.config})).status,'ok');}
  await h.settle();const reloads=h.reloads().length;release();await h.settle();await h.update({status:'complete'});
  assert.equal(await h.run('hasSpoofReady(1,"https://example.com/next")'),false,action);
  assert.equal(h.run('attachmentOwners.get(1)?.configured===true'),false,action);
  if(action!=='disable')assert.equal(h.reloads().length,reloads,action+' must not revive auto refresh');
 }
});
function documentWire(h,actual=()=>h.tabs.get(1)?.url){
 const send=h.chrome.debugger.sendCommand,commands=[];
 h.chrome.debugger.sendCommand=(t,m,p,cb)=>{
  commands.push({t,m,p,actual:actual()});
  if(m==='Runtime.evaluate'&&p.expression==='location.href'&&h.attached.has(t.tabId))return cb({result:{value:actual()}});
  return send(t,m,p,cb);
 };
 return commands;
}
test('240 B1a excluded committed document is not configured for a pending public navigation',async()=>{
 const h=harness();h.local.excludedDomains=['excluded.example'];
 h.tabs.set(1,{id:1,url:'https://excluded.example/old',pendingUrl:'https://example.com/new',status:'loading'});
 const commands=documentWire(h);
 h.events.beforeNavigate({tabId:1,frameId:0,url:h.tabs.get(1).pendingUrl});await h.settle();
 assert.equal(commands.some(c=>c.m.startsWith('Emulation.')),false,'pendingUrl must not authorize Emulation on the excluded old document');
 assert.equal(h.attached.has(1),false);assert.equal(h.reloads().length,0);
 h.tabs.set(1,{id:1,url:'https://example.com/new',status:'loading'});
 await h.update({url:'https://example.com/new',status:'loading'});
 assert.equal(h.attached.has(1),true);assert.ok(commands.some(c=>c.m==='Emulation.setTimezoneOverride'));
 await h.update({status:'complete'});assert.equal(h.reloads().length,0);
 assert.equal((await wire(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state.firstLoad.state,'unconfirmed');
});
