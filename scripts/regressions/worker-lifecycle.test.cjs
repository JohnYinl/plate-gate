const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness:H}=require('./runtime-harness.cjs');
const ask=(h,r)=>h.run(`handleV2(${JSON.stringify(r)})`);
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
const fail=(h,message,cb)=>{h.chrome.runtime.lastError={message};cb();h.chrome.runtime.lastError=null;};
async function setup(){
 const h=H();h.local.workerConfig={sharedWorkerEnabled:true};h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};
 await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');await h.settle();
 const s={targets:['life-worker'],native:new Set(),commands:[],detaches:[],refused:new Set(),fault:null};
 const original={...h.chrome.debugger};
 h.chrome.debugger.getTargets=async()=>[...await original.getTargets(),...s.targets.map(id=>({id,type:'worker',url:'https://example.com/'+id,attached:s.native.has(id)}))];
 h.chrome.debugger.attach=(t,v,cb)=>t.targetId?(s.native.add(t.targetId),cb()):original.attach(t,v,cb);
 h.chrome.debugger.detach=(t,cb)=>{if(!t.targetId)return original.detach(t,cb);s.detaches.push(t.targetId);if(s.holdDetach){s.releaseDetach=()=>fail(h,'Cannot attach to this target.',cb);s.holdDetach=false;return;}if(s.refused.has(t.targetId))return fail(h,'Cannot attach to this target.',cb);s.native.delete(t.targetId);cb();};
 h.chrome.debugger.sendCommand=(t,m,p,cb)=>{if(!t.targetId)return original.sendCommand(t,m,p,cb);s.commands.push({id:t.targetId,m,p});if(s.holdCommand){s.holdCommand=false;s.releaseCommand=()=>cb({});return;}if(s.fault===m)return fail(h,'worker capability refused',cb);cb({});};
 await h.run('scanUnattachedWorkerTargets()');await h.settle();return {h,s};
}
async function save(h){const c=await ask(h,{op:'snapshot'});c.config.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};return wire(h,{op:'commit',config:c.config,revision:c.revision,applyOpenTabs:false});}
async function crash(h,s){s.refused.add('life-worker');h.events.debugEvent({targetId:'life-worker'},'Inspector.targetCrashed',{});await h.settle();}
const cleanup=h=>JSON.parse(h.run('JSON.stringify(getWorkerCleanupState(1))'));
test('lifecycle233 02 ready waits old detach callback then safely reowns latest configuration',async()=>{
 const {h,s}=await setup();const old=h.run('directWorkerOwners.get("life-worker")');s.holdDetach=true;
 h.events.debugEvent({targetId:'life-worker'},'Inspector.targetCrashed',{});await h.settle();
 h.local.timezoneConfig.timezone='Asia/Tokyo';h.events.debugEvent({targetId:'life-worker'},'Inspector.targetReloadedAfterCrash',{});await h.settle();
 assert.equal(cleanup(h).terminatedCount,0);s.releaseDetach();await h.settle();
 assert.notEqual(h.run('directWorkerOwners.get("life-worker")'),old,'ready must retry after the old crashed detach settles');
 assert.equal(cleanup(h).pendingCount,0);assert.equal(s.detaches.length,2);assert.ok(s.commands.some(c=>c.p.timezoneId==='Asia/Tokyo'));
 assert.notEqual(h.run('debuggerStateByTab.get(1).status'),'error');assert.deepEqual(h.reloads(),[]);
});
test('lifecycle233 03 disable saves with terminated ledger visible and ready only releases',async()=>{
 const {h,s}=await setup();await crash(h,s);const commands=s.commands.length;
 const off=await wire(h,{op:'enable',enabled:false,revision:0});assert.equal(off.status,'ok');assert.equal(h.attached.size,0);assert.equal(cleanup(h).pendingCount,1);assert.equal(s.detaches.length,1);
 const d=await ask(h,{op:'diagnosticSnapshot'});assert.deepEqual(JSON.parse(JSON.stringify(d.snapshot.workerCleanup)),{pendingCount:1,terminatedCount:1,unconfirmedCount:0});assert.equal(JSON.stringify(d.snapshot).includes('life-worker'),false);
 const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();await u.run('status()');assert.match(u.elements.get('effect-reason').textContent,/后台脚本已停止.*清理连接/);
 s.refused.clear();h.events.debugEvent({targetId:'life-worker'},'Inspector.targetReloadedAfterCrash',{});await h.settle();assert.equal(cleanup(h).pendingCount,0);assert.equal(s.native.size,0);assert.equal(s.commands.length,commands);
});
test('lifecycle233 04 ready recovery capability refusal is real page error and explicit apply repairs',async()=>{
 const {h,s}=await setup();await crash(h,s);await save(h);s.refused.clear();s.fault='Network.setUserAgentOverride';
 h.events.debugEvent({targetId:'life-worker'},'Inspector.targetReloadedAfterCrash',{});await h.settle();
 assert.equal(h.run('debuggerStateByTab.get(1).status'),'error');assert.equal(h.local.pendingApplication.state,'error');assert.equal(h.session.applicationReport.rows[0].status,'failed');
 s.fault=null;const c=await ask(h,{op:'snapshot'});assert.equal((await wire(h,{op:'applyPending',revision:c.revision})).status,'ok');assert.equal(h.local.pendingApplication,null);
});
test('lifecycle233 05 terminal evidence converges only proven late Worker cleanup failure preserving independent pending',async()=>{
 const {h,s}=await setup();s.targets.push('late-worker');s.holdCommand=true;const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();
 // Shutdown cancellation is unknown until the native lifecycle event arrives.
 s.refused.add('late-worker');const off=await wire(h,{op:'enable',enabled:false,revision:0});await scan;await h.settle();assert.equal(off.status,'error');
 assert.equal(h.local.pendingApplication.reason,'EXTENSION_TRANSITION_FAILED');
 // A successful explicit transition retry can leave a late-attach-only debt.
 // Build the same production scanner path: attach completes after successful off.
 const h2=H();h2.local.workerConfig={sharedWorkerEnabled:true};await h2.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');await h2.settle();
 const orig={...h2.chrome.debugger};let release;
 h2.chrome.debugger.getTargets=async()=>[...await orig.getTargets(),{id:'late',type:'worker',url:'https://example.com/late',attached:false}];
 h2.chrome.debugger.attach=(t,v,cb)=>t.targetId?release=cb:orig.attach(t,v,cb);
 h2.chrome.debugger.detach=(t,cb)=>t.targetId?fail(h2,'Cannot attach to this target.',cb):orig.detach(t,cb);
 h2.local.pendingApplication={revision:0,state:'saved',reason:'independent-page-intent'};
 const late=h2.run('scanUnattachedWorkerTargets()');await h2.settle();assert.equal((await wire(h2,{op:'enable',enabled:false,revision:0})).status,'ok');release();await late;await h2.settle();
 assert.equal(h2.session.applicationReport.rows[0].reason,'WORKER_CLEANUP_FAILED');
 h2.events.debugEvent({targetId:'late'},'Inspector.targetCrashed',{});await h2.settle();
 assert.equal(h2.local.pendingApplication.reason,'independent-page-intent');assert.notEqual(h2.session.applicationReport.rows[0].status,'failed');assert.notEqual(h2.run('debuggerStateByTab.get(1).status'),'error');
 // First shutdown had other runtime work not yet attempted: do not erase it.
 h.events.debugEvent({targetId:'late-worker'},'Inspector.targetCrashed',{});await h.settle();assert.equal(h.local.pendingApplication.reason,'EXTENSION_TRANSITION_FAILED');
});
test('lifecycle233 06 absent unknown cancelled worker blocks saved-off UI and retry remains reachable',async()=>{
 const {h,s}=await setup();s.targets=[];s.refused.add('life-worker');
 assert.equal(cleanup(h).pendingCount,0);await h.run('detachDirectWorkerTarget("life-worker").catch(()=>{})');assert.equal(cleanup(h).unconfirmedCount,1);
 assert.equal((await save(h)).status,'error');assert.equal(cleanup(h).terminatedCount,0);
 const c=await ask(h,{op:'snapshot'});assert.equal((await wire(h,{op:'enable',enabled:false,revision:c.revision})).status,'error');
 const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();await u.run('status()');assert.match(u.elements.get('environment-state').textContent,/已关闭，仍有后台连接待检查/);assert.equal(u.elements.get('apply-pending').disabled,false);
 s.refused.clear();const latest=await ask(h,{op:'snapshot'});assert.equal((await wire(h,{op:'enable',enabled:false,revision:latest.revision})).status,'ok');assert.equal(cleanup(h).pendingCount,0);
});
test('lifecycle233 boundary new target and second tab do not inherit terminated debt',async()=>{
 const {h,s}=await setup();await crash(h,s);const owner=h.run('directWorkerOwners.get("life-worker")');s.targets.push('new-worker');await h.run('scanUnattachedWorkerTargets()');
 h.tabs.set(2,{id:2,url:'https://second.example/b',status:'complete'});await h.run('ensureDebuggerAttached(2,{reloadOnAttach:false})');await h.settle();
 assert.equal((await save(h)).status,'ok');assert.equal(s.native.has('new-worker'),true);assert.equal(h.run('directWorkerOwners.get("life-worker")'),owner);
 assert.equal(h.run('getWorkerCleanupState(2).pendingCount'),0);assert.equal(h.run('getWorkerCleanupState().pendingCount'),1);assert.ok(s.commands.some(c=>c.id==='new-worker'&&c.p.timezoneId==='Asia/Tokyo'));assert.deepEqual(h.reloads(),[]);
});
test('lifecycle233 boundary real main failure and independent pending survive terminal callback',async()=>{
 const {h,s}=await setup();h.run('setDebuggerState(1,"error","page permission denied")');h.local.pendingApplication={revision:0,state:'error',reason:'EXTENSION_TRANSITION_FAILED',previousPending:{reason:'independent'}};
 await crash(h,s);assert.equal(h.run('debuggerStateByTab.get(1).message'),'page permission denied');assert.equal(h.local.pendingApplication.reason,'EXTENSION_TRANSITION_FAILED');
 const send=h.chrome.debugger.sendCommand;h.chrome.debugger.sendCommand=(t,m,p,cb)=>t.tabId===1&&m==='Emulation.setGeolocationOverride'?fail(h,'page geolocation refused',cb):send(t,m,p,cb);
 h.local.manualLocationConfig={enabled:true,latitude:1,longitude:2};assert.equal((await save(h)).status,'error');assert.match(h.run('debuggerStateByTab.get(1).message'),/page geolocation refused/);
});
test('lifecycle233 boundary onDetach is native release and cleanup getter is isolated data',async()=>{
 const {h,s}=await setup();await crash(h,s);const d=cleanup(h);d.items[0].terminalEvidence=false;d.items.length=0;assert.equal(cleanup(h).terminatedCount,1);
 s.native.delete('life-worker');h.events.detach({targetId:'life-worker'},'target_closed');await h.settle();assert.equal(cleanup(h).pendingCount,0);assert.equal(h.run('directlyAttachedWorkerTargets.size'),0);
});
test('lifecycle233 01 terminated Worker save is non-error with native owner and visible cleanup debt',async()=>{
 const {h,s}=await setup();await crash(h,s);const owner=h.run('directWorkerOwners.get("life-worker")');const commands=s.commands.length;
 const saved=await save(h);assert.equal(saved.status,'ok');assert.equal(h.session.applicationReport.rows[0].status,'synced');
 assert.equal(h.run('directWorkerOwners.get("life-worker")'),owner);assert.equal(s.native.has('life-worker'),true);assert.match(owner.cleanupError.message,/Cannot attach/);
 assert.equal(s.detaches.length,1);assert.equal(s.commands.length,commands);assert.deepEqual(h.reloads(),[]);
 assert.deepEqual(cleanup(h),{pendingCount:1,terminatedCount:1,unconfirmedCount:0,items:[{targetId:'life-worker',tabId:1,lifecycle:'terminated',terminalEvidence:true,lastError:'Cannot attach to this target.',nativeReleased:false}]});
 const state=(await ask(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state;assert.equal(state.workerCleanup.terminatedCount,1);
 const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();await h.settle();await u.run('status()');
 assert.match(u.elements.get('environment-state').textContent,/已连接/);assert.match(u.elements.get('effect-reason').textContent,/后台脚本已停止.*清理连接/);
});
