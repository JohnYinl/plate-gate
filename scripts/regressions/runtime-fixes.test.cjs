const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const message=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
function failCommand(h,match){const orig=h.chrome.debugger.sendCommand;h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(match(s,m)){h.chrome.runtime.lastError={message:'controlled command refusal'};cb();h.chrome.runtime.lastError=null;return;}return orig(s,m,p,cb);};return ()=>h.chrome.debugger.sendCommand=orig;}
test('refresh command refusal stays attached, reports capability and preserves saved pending until explicit retry',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 const restore=failCommand(h,(s,m)=>m==='Network.setUserAgentOverride');
 const c=(await h.run('readConfiguration()')).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};
 const reply=await message(h,{op:'commit',config:c,revision:0,applyOpenTabs:true});
 assert.equal(reply.status,'error');assert.equal(reply.saved,true);assert.equal(reply.revision,1);assert.equal(h.local.pendingApplication.state,'error');
 const status=await h.run('getEnvironmentStatus(1)');assert.equal(status.attached,true);assert.equal(status.status,'error');assert.match(status.message,/Network.setUserAgentOverride/);assert.equal(h.reloads().length,0);
 await h.settle();assert.equal(h.reloads().length,0,'no automatic retry reload');restore();
 const retry=await message(h,{op:'applyPending',revision:1});assert.equal(retry.status,'ok');assert.equal(h.local.pendingApplication,null);assert.equal((await h.run('getEnvironmentStatus(1)')).status,'attached');assert.equal(h.reloads().length,1);
});

test('disable privacy refusal acknowledges saved revision and same-value retry releases control without changing policy',async()=>{
 const h=harness();h.local.webRtcConfig={globalMode:'strict'};let clears=0;
 h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(o,cb)=>{clears++;h.chrome.runtime.lastError={message:'controlled privacy refusal'};cb();h.chrome.runtime.lastError=null;};
 const reply=await message(h,{op:'enable',enabled:false,revision:0});
 assert.equal(reply.status,'error');assert.equal(h.local.extensionEnabled,false);assert.equal(reply.saved,true);assert.equal(reply.revision,1);assert.equal(h.local.configRevision,1);assert.equal(reply.pendingApplication.state,'error');assert.equal(h.local.webRtcApplication.state,'error');
 const stale=await message(h,{op:'enable',enabled:true,revision:0});assert.equal(stale.status,'error');assert.match(stale.message,/冲突/);assert.equal(clears,1);
 h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(o,cb)=>{clears++;cb();};
 const retry=await message(h,{op:'enable',enabled:false,revision:1});assert.equal(retry.status,'ok');assert.equal(retry.revision,2);assert.equal(retry.state.enabled,false);assert.equal(clears,2);assert.equal(h.local.pendingApplication,null);assert.equal(h.local.webRtcApplication.state,'inactive');assert.equal(h.local.webRtcConfig.globalMode,'strict');
});

test('jitter keeps polar and antimeridian coordinates legal and ordinary sites byte-stable',async()=>{
 const h=harness();
 for(const lat of [-90,90])for(const lng of [-180,180])for(const host of ['example.com','a.com','b.com','test.example','north.example']){
  h.local.manualLocationConfig={enabled:true,latitude:lat,longitude:lng};const a=await h.run(`getEnvironmentProfile(${JSON.stringify(host)})`);assert.ok(Math.abs(a.location.latitude)<=90,JSON.stringify(a.location));assert.ok(Math.abs(a.location.longitude)<=180,JSON.stringify(a.location));assert.equal(JSON.stringify(a),JSON.stringify(await h.run(`getEnvironmentProfile(${JSON.stringify(host)})`)));
 }
 h.local.manualLocationConfig={enabled:true,latitude:35,longitude:139};
 const a=await h.run('getEnvironmentProfile("example.com")'),j=h.run('seededGeoJitter("example.com")');assert.equal(a.location.latitude,35+j.dLat);assert.equal(a.location.longitude,139+j.dLng);assert.equal(a.location.accuracy,50);
});

test('child refresh failure is tab-scoped and does not stop other tabs',async()=>{
 const h=harness();h.tabs.set(2,{id:2,url:'https://second.example/',status:'complete'});await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false});');await h.run('ensureDebuggerAttached(2,{reloadOnAttach:false})');h.run("childSessionsByTab.set(1,new Set(['child-one']))");
 const restore=failCommand(h,(s,m)=>s.sessionId==='child-one'&&m==='Emulation.setGeolocationOverride');h.local.manualLocationConfig={enabled:true,latitude:35,longitude:139};
 await assert.rejects(h.run('refreshDebuggerEnvironment({reload:false})'),e=>e.refreshFailures.length===1&&e.refreshFailures[0].tabId===1);assert.equal((await h.run('getEnvironmentStatus(1)')).attached,true);assert.match((await h.run('getEnvironmentStatus(1)')).message,/child-one.*Geolocation/);assert.equal((await h.run('getEnvironmentStatus(2)')).status,'attached');assert.equal(h.reloads().length,0);restore();
 await h.run('refreshDebuggerEnvironment({reload:false})');assert.equal((await h.run('getEnvironmentStatus(1)')).status,'attached');
});
test('applyPending failure after a successful deferred save records retryable saved metadata',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');const c=(await h.run('readConfiguration()')).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};
 assert.equal((await message(h,{op:'commit',config:c,revision:0})).status,'ok');assert.equal(h.local.pendingApplication.state,'saved');failCommand(h,(s,m)=>m==='Network.setUserAgentOverride');
 const reply=await message(h,{op:'applyPending',revision:1});assert.equal(reply.status,'error');assert.equal(reply.saved,true);assert.equal(reply.revision,1);assert.equal(h.local.pendingApplication.state,'error');assert.equal(h.reloads().length,0);
});
test('switch save publishes enabled and revision together before privacy completion and rejects queued stale editor',async()=>{
 const h=harness();let release;h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(o,cb)=>{release=cb;};
 const off=message(h,{op:'enable',enabled:false,revision:0});await h.settle();assert.equal(typeof release,'function');assert.equal(h.local.extensionEnabled,false);assert.equal(h.local.configRevision,1);
 const stale=message(h,{op:'enable',enabled:true,revision:0});release();assert.equal((await off).status,'ok');assert.match((await stale).message,/冲突/);assert.equal(h.local.extensionEnabled,false);
});
test('storage refusal before switch persistence has no saved metadata or runtime cleanup',async()=>{
 const h=harness();let clears=0;h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(o,cb)=>{clears++;cb();};h.chrome.storage.local.set=async()=>{throw Error('storage denied');};
 const r=await message(h,{op:'enable',enabled:false,revision:0});assert.equal(r.status,'error');assert.equal(r.saved,undefined);assert.equal(h.local.extensionEnabled,true);assert.equal(h.local.configRevision,undefined);assert.equal(clears,0);
});
test('same-value switch retry preserves independent page application intent',async()=>{
 const h=harness();h.local.pendingApplication={revision:0,state:'saved',reason:'page cache'};const prior=structuredClone(h.local.pendingApplication);h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(o,cb)=>{h.chrome.runtime.lastError={message:'denied'};cb();h.chrome.runtime.lastError=null;};
 await message(h,{op:'enable',enabled:false,revision:0});h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(o,cb)=>cb();await message(h,{op:'enable',enabled:false,revision:1});assert.deepEqual(h.local.pendingApplication,prior);
});
