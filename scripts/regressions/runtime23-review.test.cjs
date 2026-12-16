const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness:H}=require('./runtime-harness.cjs');
const ask=(h,r)=>h.run(`handleV2(${JSON.stringify(r)})`);
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
const fail=(h,message,cb)=>{h.chrome.runtime.lastError={message};cb();h.chrome.runtime.lastError=null;};
async function workerHarness(){
 const h=H();h.local.workerConfig={sharedWorkerEnabled:true};await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');await h.settle();
 const state={attached:false,attaches:0,detaches:0,commands:[],held:[],delay:true,refuseDetach:false};
 const {getTargets:get,attach,detach,sendCommand:send}=h.chrome.debugger;
 h.chrome.debugger.getTargets=async()=>[...await get(),{id:'worker-review',type:'worker',url:'https://example.com/worker.js',attached:state.attached}];
 h.chrome.debugger.attach=(s,v,cb)=>{if(s.targetId!=='worker-review')return attach(s,v,cb);state.attaches++;const run=()=>{state.attached=true;cb();};if(state.delay)state.held.push(run);else run();};
 h.chrome.debugger.detach=(s,cb)=>{if(s.targetId!=='worker-review')return detach(s,cb);state.detaches++;if(state.refuseDetach)return fail(h,'worker detach refused',cb);state.attached=false;cb();};
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(s.targetId!=='worker-review')return send(s,m,p,cb);state.commands.push({m,p});if(state.holdCommand){state.holdCommand=false;state.releaseCommand=()=>cb({});}else cb({});};
 return {h,state};
}
for(const reenable of [false,true])test(`review23 R1 late direct Worker attach disable reenable=${reenable}`,async()=>{
 const {h,state:s}=await workerHarness();const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(s.held.length,1);
 await ask(h,{op:'enable',enabled:false,revision:0});if(reenable)await ask(h,{op:'enable',enabled:true,revision:1});
 s.delay=false;s.held.shift()();await scan;await h.settle();
 assert.equal(s.commands.length,0,'stale flight must issue no environment commands');assert.equal(s.attached,false,'old session must be released');
 if(reenable){await h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(s.attached,true);assert.equal(s.attaches,2);assert.equal(s.detaches,1);assert.equal(h.run('directlyAttachedWorkerTargets.get("worker-review")'),1);}
});
test('review23 R1 overlapping direct Worker scans share pending ownership',async()=>{
 const {h,state:s}=await workerHarness();const a=h.run('scanUnattachedWorkerTargets()');await h.settle();const b=h.run('scanUnattachedWorkerTargets()');await h.settle();
 const observed=s.attaches;s.delay=false;for(const release of s.held.splice(0))release();await Promise.all([a,b]);assert.equal(observed,1);
});
test('review23 R1 direct Worker configure cancellation and refused cleanup stays owned',async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;s.holdCommand=true;const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(typeof s.releaseCommand,'function');s.refuseDetach=true;
 const off=await wire(h,{op:'enable',enabled:false,revision:0});s.releaseCommand();await scan;await h.settle();
 assert.equal(off.status,'error');assert.equal(off.saved,true);assert.equal(s.attached,true);assert.equal(h.run('directlyAttachedWorkerTargets.has("worker-review")'),true);assert.equal(s.commands.length,1);assert.ok(h.local.pendingApplication);
 s.refuseDetach=false;await ask(h,{op:'enable',enabled:false,revision:1});assert.equal(s.attached,false);assert.equal(h.run('directlyAttachedWorkerTargets.size'),0);
});
// Chromium SharedWorker destruction emits Inspector.targetCrashed without
// AgentHostClosed. Explicit debugger.detach responds to pending commands.
for(const ending of ['shared-worker-death','disable','agent-host-closed'])test(`review23 R1 pending command lifecycle ${ending}`,async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;s.holdCommand=true;
 const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(typeof s.releaseCommand,'function');
 const detach=h.chrome.debugger.detach;
 h.chrome.debugger.detach=(target,cb)=>{if(target.targetId==='worker-review'){s.releaseCommand();}return detach(target,cb);};
 if(ending==='shared-worker-death')h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});
 else if(ending==='disable')await wire(h,{op:'enable',enabled:false,revision:0});
 else {s.attached=false;s.releaseCommand();h.events.detach({targetId:'worker-review'},'target_closed');}
 await h.settle();assert.equal(h.run('!!workerTargetScanFlight'),false,'dead worker must not block global scan');
 await scan;assert.equal(s.commands.length,1,'no configuration after the worker lifetime ended');
 assert.equal(h.run('directWorkerOwners.size'),0);assert.equal(s.attached,false);
 if(ending==='disable')await wire(h,{op:'enable',enabled:true,revision:1});
 await h.run('scanUnattachedWorkerTargets()');await h.settle();
 assert.equal(s.attached,true,'next native lifetime can acquire ownership');assert.equal(s.attaches,2);assert.equal(h.run('directWorkerOwners.size'),1);
});
// Native continuation seq289-291: targetCrashed, detach refusal, no command
// callback. Kept RED as the exact handoff blocker; do not hide behind 218 green.
test('review23 R1 native dead SharedWorker detach refusal cannot block other workers',async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;s.holdCommand=true;
 h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(typeof s.releaseCommand,'function');
 const get=h.chrome.debugger.getTargets,detach=h.chrome.debugger.detach;
 h.chrome.debugger.getTargets=async()=> (await get()).filter(t=>t.id!=='worker-review');
 h.chrome.debugger.detach=(target,cb)=>target.targetId==='worker-review'?fail(h,'Cannot attach to this target.',cb):detach(target,cb);
 h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});await h.settle();
 assert.equal(h.run('!!workerTargetScanFlight'),false,'known-dead Worker must not keep global scan waiting on an inaccessible native callback');
});
test('review23 cancellation refusal is single-attempt and save-only never revives cancelled owner',async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;s.holdCommand=true;h.run('scanUnattachedWorkerTargets()');await h.settle();s.refuseDetach=true;
 h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});await h.settle();
 const token=h.run('directWorkerOwners.get("worker-review")');assert.equal(token.cancelled,true);assert.match(token.cleanupError?.message||'',/refused/);
 assert.equal(s.detaches,1);h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(s.detaches,1);
 let saved;saveTokyo(h).then(r=>saved=r);await h.settle();assert.ok(saved,'save-only must settle without the dead command callback');assert.equal(saved.status,'ok');assert.equal(h.run('getWorkerCleanupState(1).terminatedCount'),1);assert.equal(s.commands.length,1);assert.equal(s.detaches,1);assert.equal(h.run('directWorkerOwners.get("worker-review")'),token);
});
test('review23 cancellation shutdown cleans live workers and main once despite dead refusal',async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;await h.run('scanUnattachedWorkerTargets()');s.refuseDetach=true;
 const detach=h.chrome.debugger.detach;let live=0,main=0;
 h.run('directWorkerOwners.set("live-worker",{tabId:1,url:"https://example.com/live",generation:attachmentGeneration});directlyAttachedWorkerTargets.set("live-worker",1)');
 h.chrome.debugger.detach=(target,cb)=>{if(target.targetId==='live-worker'){live++;cb();return;}if(target.tabId===1){main++;h.events.detach({tabId:1},'canceled_by_user');}return detach(target,cb);};
 const off=await wire(h,{op:'enable',enabled:false,revision:0});await h.settle();assert.equal(off.status,'error');assert.equal(off.saved,true);assert.equal(s.detaches,1);assert.equal(live,1);assert.equal(main,1);assert.equal(h.attached.size,0);assert.equal(h.run('directWorkerOwners.size'),1);assert.equal(h.run('debuggerStateByTab.get(1).status'),'error');
});
for(const completion of ['success','locale-error'])test(`review23 cancellation late ${completion} cannot command or detach recovered same target`,async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;
 const send=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(target,m,p,cb)=>{if(target.targetId==='worker-review'&&m==='Emulation.setLocaleOverride'&&!release){s.commands.push({m,p});release=()=>completion==='locale-error'?fail(h,'Another locale override is already in effect',cb):cb({});return;}return send(target,m,p,cb);};
 const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(typeof release,'function');const old=h.run('directWorkerOwners.get("worker-review")');s.refuseDetach=true;
 h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});await h.settle();assert.equal(h.run('!!workerTargetScanFlight'),false);await scan;assert.equal(h.run('directWorkerOwners.get("worker-review")'),old);
 // First real-state change still refuses; duplicate ready notification cannot retry.
 h.events.debugEvent({targetId:'worker-review'},'Inspector.targetReloadedAfterCrash',{});await h.settle();assert.equal(s.detaches,2);h.events.debugEvent({targetId:'worker-review'},'Inspector.targetReloadedAfterCrash',{});await h.settle();assert.equal(s.detaches,2);
 s.refuseDetach=false;await h.run('detachDirectWorkerTarget("worker-review",directWorkerOwners.get("worker-review"),{retry:true})');await h.run('scanUnattachedWorkerTargets()');const next=h.run('directWorkerOwners.get("worker-review")');assert.notEqual(next,old);assert.equal(s.attached,true);
 const commands=s.commands.length,detaches=s.detaches;release();await h.settle();assert.equal(s.commands.length,commands);assert.equal(s.detaches,detaches);assert.equal(h.run('directWorkerOwners.get("worker-review")'),next);
});
for(const enabled of [true,false])test(`review23 cancellation native recovery cleanup respects enabled=${enabled}`,async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;s.holdCommand=true;h.run('scanUnattachedWorkerTargets()');await h.settle();s.refuseDetach=true;
 h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});await h.settle();assert.equal(h.run('!!workerTargetScanFlight'),false);
 if(!enabled)await wire(h,{op:'enable',enabled:false,revision:0});const before=s.detaches;s.refuseDetach=false;
 h.events.debugEvent({targetId:'worker-review'},'Inspector.targetReloadedAfterCrash',{});await h.settle();assert.equal(s.detaches,before+1);assert.equal(s.attached,enabled);assert.equal(h.run('directWorkerOwners.size'),enabled?1:0);const commands=s.commands.length;s.releaseCommand();await h.settle();assert.equal(s.commands.length,commands);
});
test('review23 cancellation already pending save-only exits without cleaning main',async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;await h.run('scanUnattachedWorkerTargets()');s.commands=[];s.holdCommand=true;
 let saved;saveTokyo(h).then(r=>saved=r);await h.settle();assert.equal(typeof s.releaseCommand,'function');s.refuseDetach=true;h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});await h.settle();
 assert.ok(saved);assert.equal(saved.status,'ok');assert.equal(h.run('getWorkerCleanupState(1).terminatedCount'),1);assert.equal(h.attached.has(1),true);assert.equal(s.commands.length,1);assert.equal(s.detaches,1);s.releaseCommand();await h.settle();assert.equal(s.commands.length,1);
});
test('review23 cancellation onDetach confirms release without waiting command callback',async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;s.holdCommand=true;h.run('scanUnattachedWorkerTargets()');await h.settle();s.refuseDetach=true;
 h.events.debugEvent({targetId:'worker-review'},'Inspector.targetCrashed',{});await h.settle();s.attached=false;h.events.detach({targetId:'worker-review'},'target_closed');await h.settle();assert.equal(h.run('directWorkerOwners.size'),0);assert.equal(h.run('!!workerTargetScanFlight'),false);const count=s.commands.length;s.releaseCommand();await h.settle();assert.equal(s.commands.length,count);assert.equal(s.detaches,1);
});
test('review23 cancellation old detach rejection cannot remove or mark replacement owner',async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;await h.run('scanUnattachedWorkerTargets()');let refuse;
 const detach=h.chrome.debugger.detach;h.chrome.debugger.detach=(target,cb)=>target.targetId==='worker-review'?refuse=()=>fail(h,'old detach rejected late',cb):detach(target,cb);
 const cleanup=h.run('detachDirectWorkerTarget("worker-review")');s.attached=false;h.events.detach({targetId:'worker-review'},'target_closed');await h.run('scanUnattachedWorkerTargets()');const next=h.run('directWorkerOwners.get("worker-review")');refuse();await cleanup;assert.equal(h.run('directWorkerOwners.get("worker-review")'),next);assert.equal(next.cancelled,false);assert.equal(next.cleanupError,undefined);
});
async function twoPages(){const h=H();h.tabs.set(2,{id:2,url:'https://second.example/b',status:'complete'});for(const id of [1,2])await h.run(`ensureDebuggerAttached(${id},{reloadOnAttach:false})`);await h.settle();return h;}
test('review23 R1 late cleanup refusal retains ownership and shutdown error metadata',async()=>{
 const {h,state:s}=await workerHarness();const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();await ask(h,{op:'enable',enabled:false,revision:0});s.refuseDetach=true;s.held.shift()();await scan;await h.settle();
 assert.equal(h.local.pendingApplication?.reason,'EXTENSION_TRANSITION_FAILED');assert.equal(h.session.applicationReport.rows.find(r=>r.tabId===1).reason,'WORKER_CLEANUP_FAILED');assert.equal(s.attached,true);assert.equal(h.run('directlyAttachedWorkerTargets.has("worker-review")'),true);assert.equal(s.commands.length,0);
 s.refuseDetach=false;await ask(h,{op:'enable',enabled:false,revision:1});assert.equal(s.attached,false);assert.equal(h.run('directlyAttachedWorkerTargets.size'),0);
});
async function saveTokyo(h){const c=(await ask(h,{op:'snapshot'})).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};return wire(h,{op:'commit',config:c,revision:0,applyOpenTabs:false});}
for(const refused of [false,true])test(`review23 R3 save-only synchronizes existing child failures=${refused}`,async()=>{
 const h=H();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:'child-live',targetInfo:{type:'iframe',url:'https://child.example/frame'}});await h.settle();
 assert.equal(h.run('childSessionsByTab.get(1).has("child-live")'),true);
 const send=h.chrome.debugger.sendCommand,commands=[];
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{commands.push({s,m,p});if(refused&&s.sessionId==='child-live'&&m==='Network.setUserAgentOverride')return fail(h,'child timezone refused',cb);return send(s,m,p,cb);};
 const saved=await saveTokyo(h);assert.equal(saved.status,refused?'error':'ok');
 assert.ok(commands.some(x=>x.s.sessionId==='child-live'&&x.m==='Emulation.setTimezoneOverride'&&x.p.timezoneId==='Asia/Tokyo'));
 assert.equal(h.session.applicationReport.rows[0].status,refused?'failed':'synced');assert.ok(h.local.pendingApplication);assert.deepEqual(h.reloads(),[]);
});
for(const refused of [false,true])test(`review23 R3 save-only synchronizes owned direct Worker failures=${refused}`,async()=>{
 const {h,state:s}=await workerHarness();s.delay=false;await h.run('scanUnattachedWorkerTargets()');s.commands=[];
 const send=h.chrome.debugger.sendCommand;h.chrome.debugger.sendCommand=(target,m,p,cb)=>refused&&target.targetId==='worker-review'&&m==='Network.setUserAgentOverride'?fail(h,'worker timezone refused',cb):send(target,m,p,cb);
 const saved=await saveTokyo(h);assert.equal(saved.status,refused?'error':'ok');
 if(!refused)assert.ok(s.commands.some(x=>x.m==='Emulation.setTimezoneOverride'&&x.p.timezoneId==='Asia/Tokyo'));
 assert.equal(h.session.applicationReport.rows[0].status,refused?'failed':'synced');assert.ok(h.local.pendingApplication);assert.deepEqual(h.reloads(),[]);assert.equal(s.attached,true);
});
for(const bothFail of [false,true])test(`review23 R2 save-only exact retry retains other page intent bothFail=${bothFail}`,async()=>{
 const h=await twoPages(),send=h.chrome.debugger.sendCommand;let refuse=true;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>refuse&&m==='Network.setUserAgentOverride'&&(bothFail||s.tabId===2)?fail(h,'timezone refused',cb):send(s,m,p,cb);
 const saved=await saveTokyo(h);assert.equal(saved.status,'error');assert.deepEqual(h.reloads(),[]);const report=h.session.applicationReport;refuse=false;
 const retry=await wire(h,{op:'retryApplication',revision:1,reportId:report.id,tabId:2,url:h.tabs.get(2).url});
 assert.equal(retry.status,bothFail?'error':'ok');assert.ok(h.local.pendingApplication,'first page is still pending despite sync-only success');if(bothFail)assert.equal(h.local.pendingApplication.state,'error');
 assert.deepEqual(h.reloads().map(r=>r[1]),[2]);assert.equal(new Map(h.session.pendingConfigTabs).get(1),h.tabs.get(1).url);
 await h.events.activated({tabId:1});await h.settle();assert.deepEqual(h.reloads().map(r=>r[1]),[2],'save-only never grants automatic reload');
 await h.update({status:'complete'});await ask(h,{op:'applyPending',revision:1});assert.equal(h.local.pendingApplication,null);assert.equal(new Map(h.session.pendingConfigTabs).size,0);
});
