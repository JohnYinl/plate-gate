const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness:H}=require('./runtime-harness.cjs');
const ask=(h,r)=>h.run(`handleV2(${JSON.stringify(r)})`);
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
test('runtime23 B failed native restoration retains exact URL and retries',async()=>{
 const h=H();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 const c=(await ask(h,{op:'snapshot'})).config;c.excludedDomains=['example.com'];c.siteScopeConfig.excludedDomains=c.excludedDomains;
 await ask(h,{op:'commit',config:c,revision:0});h.failReload=true;
 const r=await wire(h,{op:'applyPending',revision:1});assert.equal(r.status,'error');assert.equal(r.saved,true);
 assert.equal(new Map(h.session.pendingConfigTabs).get(1),h.tabs.get(1).url);assert.ok(h.local.pendingApplication);
 h.failReload=false;await ask(h,{op:'applyPending',revision:1});assert.equal(h.reloads().length,1);assert.equal(h.local.pendingApplication,null);
});
test('runtime23 C all windows report never-attached failure and exact retry only failed page',async()=>{
 const h=H();h.tabs.get(1).windowId=10;h.tabs.set(2,{id:2,windowId:20,url:'https://other.example/b',status:'complete'});
 const attach=h.chrome.debugger.attach;let refuse=true;
 h.chrome.debugger.attach=(...a)=>a[0].tabId===2&&refuse?fail(h,'Another debugger is already attached to the tab',a.at(-1)):attach(...a);
 const c=(await ask(h,{op:'snapshot'})).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};
 const r=await wire(h,{op:'commit',config:c,revision:0,applyOpenTabs:true});assert.ok(h.local.pendingApplication);assert.equal(r.saved,true);
 const {report}=await ask(h,{op:'applicationReport'});assert.equal(report.revision,1);assert.equal(report.rows.length,2);assert.equal(report.rows.find(r=>r.tabId===2).status,'failed');
 const before=JSON.stringify(h.calls);assert.deepEqual(await h.run('getApplicationReport()'),report);await ask(h,{op:'applicationReport'});assert.equal(JSON.stringify(h.calls),before);
 refuse=false;await ask(h,{op:'retryApplication',revision:1,reportId:report.id,tabId:2,url:h.tabs.get(2).url});assert.deepEqual(h.reloads().map(r=>r[1]),[1,2]);assert.equal(h.local.pendingApplication,null);
 assert.equal(h.local.applicationReport,undefined);assert.equal(h.session.applicationReport.action,'retry');
});
test('runtime23 N3 deferred complete updates same report without read side effects',async()=>{
 const h=H();h.tabs.get(1).status='loading';const c=(await ask(h,{op:'snapshot'})).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};
 await ask(h,{op:'commit',config:c,revision:0,applyOpenTabs:true});let report=(await ask(h,{op:'applicationReport'})).report;assert.equal(report.rows[0].status,'deferred');assert.equal(h.local.pendingApplication,null);
 await h.update({status:'complete'});const next=(await ask(h,{op:'applicationReport'})).report;assert.equal(next.id,report.id);assert.equal(next.rows[0].status,'reload-requested');assert.equal(h.local.pendingApplication,null);assert.equal(h.reloads().length,1);
});
test('runtime23 N3 repair enable disable create explicit reports',async()=>{
 const h=H();await ask(h,{op:'repair',tabId:1,url:h.tabs.get(1).url});assert.equal(h.session.applicationReport?.action,'repair');
 await ask(h,{op:'enable',enabled:false,revision:0});assert.equal(h.session.applicationReport.action,'disable');
 await ask(h,{op:'enable',enabled:true,revision:1});assert.equal(h.session.applicationReport.action,'enable');
});
for(const level of ['controlled_by_this_extension','controlled_by_other_extensions','not_controllable','controllable_by_this_extension'])test(`runtime23 N4 native WebRTC read only ${level}`,async()=>{
 const h=H();let reads=0,writes=0;const setting=h.chrome.privacy.network.webRTCIPHandlingPolicy;
 setting.get=(o,cb)=>{reads++;assert.equal(o.incognito,false);cb({value:'default',levelOfControl:level});};setting.set=setting.clear=()=>{writes++;throw Error('unexpected write');};
 const r=await wire(h,{op:'webRtcControl'});assert.equal(r.status,'ok');assert.equal(r.control.policy,'default');assert.equal(r.control.levelOfControl,level);assert.equal(r.control.available,true);assert.ok(r.control.checkedAt);assert.equal(reads,1);assert.equal(writes,0);
});
test('runtime23 N4 unavailable and rejected read never substitute stored expectation',async()=>{
 const h=H();delete h.chrome.privacy.network.webRTCIPHandlingPolicy.get;let r=await wire(h,{op:'webRtcControl'});assert.equal(r.control?.available,false);assert.equal(r.control.policy,null);
 h.chrome.privacy.network.webRTCIPHandlingPolicy.get=(o,cb)=>fail(h,'read denied',cb);r=await wire(h,{op:'webRtcControl'});assert.equal(r.control.available,false);assert.equal(r.control.levelOfControl,null);assert.ok(r.control.error);
});
test('runtime23 N3 blocked cancellation is not failure and only explicit retry clears gate',async()=>{
 const h=H();await h.run('setTabBlocked(1,true)');const c=(await ask(h,{op:'snapshot'})).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};
 const r=await wire(h,{op:'commit',config:c,revision:0,applyOpenTabs:true});assert.equal(r.status,'ok');assert.equal(h.session.applicationReport.rows[0].status,'blocked');assert.equal(h.attached.size,0);
 const report=h.session.applicationReport;await ask(h,{op:'applicationReport'});assert.equal(await h.run('isTabBlocked(1)'),true);
 await ask(h,{op:'retryApplication',revision:1,reportId:report.id,tabId:1,url:h.tabs.get(1).url});assert.equal(h.attached.size,1);
});
for(const stale of ['url','closed','revision','report'])test(`runtime23 N3 exact retry rejects stale ${stale}`,async()=>{
 const h=H();h.failReload=true;const c=(await ask(h,{op:'snapshot'})).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};await wire(h,{op:'commit',config:c,revision:0,applyOpenTabs:true});const report=h.session.applicationReport;
 if(stale==='url')h.tabs.get(1).url='https://example.com/new';if(stale==='closed')h.tabs.delete(1);if(stale==='revision')h.local.configRevision=2;
 h.failReload=false;const r=await wire(h,{op:'retryApplication',revision:1,reportId:stale==='report'?'old':report.id,tabId:1,url:report.rows[0].url});assert.equal(r.status,'error');assert.equal(h.reloads().length,0);
});
test('runtime23 N3 fallback excluded native restoration retains legacy entry reachability',async()=>{
 const h=H();h.run('fallbackSpoofTabs.set(1,"https://example.com/a")');h.local.excludedDomains=['example.com'];h.local.configRevision=1;h.local.pendingApplication={revision:1};await ask(h,{op:'applyPending',revision:1});assert.equal(h.reloads().length,1);assert.equal(h.session.applicationReport.rows[0].status,'reload-requested');
});
test('runtime23 N3 preset-only commit and disabled commit replace latest action report',async()=>{
 const h=H();const c=(await ask(h,{op:'snapshot'})).config;c.locationPresets=[{name:'a',latitude:1,longitude:2,timezone:'UTC'}];await ask(h,{op:'commit',config:c,revision:0});assert.equal(h.session.applicationReport?.action,'commit');assert.equal(h.reloads().length,0);
 h.local.extensionEnabled=false;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};await ask(h,{op:'commit',config:c,revision:1});assert.equal(h.session.applicationReport.revision,2);assert.equal(h.session.applicationReport.rows[0].reason,'EXTENSION_DISABLED');
});
test('runtime23 disable detach refusal stays owned and reports saved failure',async()=>{
 const h=H();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');h.chrome.debugger.detach=(s,cb)=>fail(h,'detach refused',cb);
 const r=await wire(h,{op:'enable',enabled:false,revision:0});assert.equal(r.status,'error');assert.equal(r.saved,true);assert.equal(h.attached.has(1),true);assert.equal(h.session.applicationReport.rows[0].status,'failed');
});
test('runtime23 B precise native retry survives another failure without refreshing other tab',async()=>{
 const h=H();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');const c=(await ask(h,{op:'snapshot'})).config;c.excludedDomains=['example.com'];c.siteScopeConfig.excludedDomains=c.excludedDomains;await ask(h,{op:'commit',config:c,revision:0});h.failReload=true;await wire(h,{op:'applyPending',revision:1});let report=h.session.applicationReport;
 let r=await wire(h,{op:'retryApplication',revision:1,reportId:report.id,tabId:1,url:report.rows[0].url});assert.equal(r.status,'error');assert.equal(new Map(h.session.pendingConfigTabs).get(1),h.tabs.get(1).url);
 report=h.session.applicationReport;h.failReload=false;h.tabs.set(2,{id:2,url:'https://other.example/',status:'complete'});await ask(h,{op:'retryApplication',revision:1,reportId:report.id,tabId:1,url:report.rows[0].url});assert.deepEqual(h.reloads().map(r=>r[1]),[1]);
});
test('runtime23 N3 native deferred rejection updates row to failed and exact retry recovers',async()=>{
 const h=H();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');const c=(await ask(h,{op:'snapshot'})).config;c.excludedDomains=['example.com'];c.siteScopeConfig.excludedDomains=c.excludedDomains;await ask(h,{op:'commit',config:c,revision:0});h.tabs.get(1).status='loading';await ask(h,{op:'applyPending',revision:1});assert.equal(h.session.applicationReport.rows[0].status,'deferred');h.failReload=true;await h.update({status:'complete'});assert.equal(h.session.applicationReport.rows[0].status,'failed');assert.ok(h.local.pendingApplication);
 h.failReload=false;const report=h.session.applicationReport;await ask(h,{op:'retryApplication',revision:1,reportId:report.id,tabId:1,url:report.rows[0].url});assert.equal(h.reloads().length,1);
});
test('runtime23 N6 snapshot service uses production diagnostic reader without sensitive URLs',async()=>{
 const h=H();await ask(h,{op:'repair',tabId:1,url:h.tabs.get(1).url});const before=JSON.stringify(h.calls),id=h.session.applicationReport.id;
 const r=await wire(h,{op:'diagnosticSnapshot'});assert.equal(r.status,'ok');assert.equal(r.snapshot.application.total,1);assert.equal(JSON.stringify(r).includes('example.com'),false);assert.equal(h.session.applicationReport.id,id);assert.equal(JSON.stringify(h.calls),before);
});
test('runtime23 A disabled during configure sends no subsequent environment command',async()=>{
 const h=H();let release;const send=h.chrome.debugger.sendCommand;const methods=[];
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{methods.push(m);if(m==='Target.setAutoAttach'&&!release)release=()=>send(s,m,p,cb);else send(s,m,p,cb);};
 h.events.activated({tabId:1});await h.settle();await ask(h,{op:'enable',enabled:false,revision:0});const before=methods.length;release();await h.settle();assert.equal(methods.slice(before).filter(m=>m.startsWith('Emulation.')).length,0);assert.equal(h.attached.size,0);
});
test('runtime23 N3 unchanged commit creates commit report without new config revision',async()=>{
 const h=H(),c=(await ask(h,{op:'snapshot'})).config;await ask(h,{op:'commit',config:c,revision:0});assert.equal(h.session.applicationReport?.action,'commit');assert.equal(h.local.configRevision,undefined);
 await ask(h,{op:'commit',config:c,revision:0,applyOpenTabs:true});assert.equal(h.session.applicationReport.action,'commit');
});
test('runtime23 N3 global DNR failure is in latest action report and saved metadata',async()=>{
 const h=H(),c=(await ask(h,{op:'snapshot'})).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.chrome.declarativeNetRequest.updateDynamicRules=(o,cb)=>fail(h,'dnr rejected',cb);
 const r=await wire(h,{op:'commit',config:c,revision:0,applyOpenTabs:true});assert.equal(r.status,'error');assert.equal(r.saved,true);assert.equal(h.session.applicationReport.globalError,'RUNTIME_APPLY_FAILED');assert.equal(h.session.applicationReport.rows[0].status,'failed');
});
test('runtime23 N3 disable late attach completion updates shutdown row',async()=>{
 const h=H();let release;const attach=h.chrome.debugger.attach;h.chrome.debugger.attach=(...a)=>release=()=>attach(...a);h.events.activated({tabId:1});await h.settle();await ask(h,{op:'enable',enabled:false,revision:0});const id=h.session.applicationReport.id;assert.equal(h.session.applicationReport.rows[0].status,'deferred');release();await h.settle();assert.equal(h.session.applicationReport.id,id);assert.equal(h.session.applicationReport.rows[0].status,'excluded');
});
test('runtime23 saved config metadata survives application report storage refusal',async()=>{
 const h=H(),c=(await ask(h,{op:'snapshot'})).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};const set=h.chrome.storage.session.set;
 h.chrome.storage.session.set=async v=>{if(v.applicationReport)throw Error('session write refused');return set(v);};const r=await wire(h,{op:'commit',config:c,revision:0});assert.equal(r.status,'error');assert.equal(r.saved,true);assert.equal(r.revision,1);assert.ok(r.pendingApplication);
});
test('runtime23 precise repair retry preserves unrelated saved page intent',async()=>{
 const h=H();h.local.pendingApplication={revision:0,state:'saved',reason:'other pages'};h.failReload=true;await ask(h,{op:'repair',tabId:1,url:h.tabs.get(1).url});const report=h.session.applicationReport;h.failReload=false;
 await ask(h,{op:'retryApplication',revision:0,reportId:report.id,tabId:1,url:report.rows[0].url});assert.ok(h.local.pendingApplication,'one-page retry cannot acknowledge every other page');
});
test('runtime23 saved switch metadata survives post-transition report write refusal',async()=>{
 const h=H();const set=h.chrome.storage.session.set;h.chrome.storage.session.set=async v=>{if(v.applicationReport?.rows.length)throw Error('session write refused');return set(v);};
 const r=await wire(h,{op:'enable',enabled:false,revision:0});assert.equal(r.status,'error');assert.equal(r.saved,true);assert.equal(r.revision,1);assert.equal(h.local.extensionEnabled,false);
});
const fail=(h,message,cb)=>{h.chrome.runtime.lastError={message};cb();h.chrome.runtime.lastError=null;};
for(const join of [false,true])test(`runtime23 D partial repair ${join?'joining':'initial'} does not reload`,async()=>{
 const h=H();const send=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'){if(join&&!release)release=()=>fail(h,'Timezone refused',cb);else fail(h,'Timezone refused',cb);}else send(s,m,p,cb);};
 let first;if(join){first=h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');await h.settle();}
 const repair=ask(h,{op:'repair',tabId:1,url:h.tabs.get(1).url});await h.settle();if(join)release();
 await repair;await first;assert.equal(h.attached.has(1),true);assert.deepEqual(h.reloads(),[]);
});
test('runtime23 A real activated listener late attach is released after disable',async()=>{
 const h=H();let release;const attach=h.chrome.debugger.attach;
 h.chrome.debugger.attach=(...args)=>{release=()=>attach(...args);};
 h.events.activated({tabId:1});await h.settle();assert.equal(typeof release,'function');
 await ask(h,{op:'enable',enabled:false,revision:0});release();await h.settle();
 assert.equal(h.local.extensionEnabled,false);assert.deepEqual([...h.attached],[]);assert.deepEqual(h.reloads(),[]);
});
test('runtime23 A disable re-enable serializes old attach cleanup before new ownership',async()=>{
 const h=H();let release;const attach=h.chrome.debugger.attach;let calls=0;
 h.chrome.debugger.attach=(...args)=>{if(++calls===1)release=()=>attach(...args);else attach(...args);};
 h.events.activated({tabId:1});await h.settle();
 await ask(h,{op:'enable',enabled:false,revision:0});
 const enabling=ask(h,{op:'enable',enabled:true,revision:1});await h.settle();release();await enabling;await h.settle();
 assert.equal(h.local.extensionEnabled,true);assert.equal(calls,2);assert.deepEqual([...h.attached],[1]);
});
