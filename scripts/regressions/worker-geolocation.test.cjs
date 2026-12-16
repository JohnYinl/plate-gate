const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness:H}=require('./runtime-harness.cjs');
const ask=(h,r)=>h.run(`handleV2(${JSON.stringify(r)})`);
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
const geo=m=>m==='Emulation.setGeolocationOverride'||m==='Emulation.clearGeolocationOverride';
const fail=(h,message,cb)=>{h.chrome.runtime.lastError={message};cb();h.chrome.runtime.lastError=null;};
async function setup(advanced=false){
 const h=H();if(advanced)h.local.workerConfig={sharedWorkerEnabled:true};h.local.manualLocationConfig={enabled:true,latitude:35,longitude:139};h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};
 await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');await h.settle();
 const observed=[],workers=new Set(),childTypes=new Map(),faults={};
 const original={...h.chrome.debugger};
 h.chrome.debugger.getTargets=async()=>[...await original.getTargets(),{id:'geo-worker',type:'worker',url:'https://example.com/worker.js',attached:workers.has('geo-worker')}];
 h.chrome.debugger.attach=(s,v,cb)=>s.targetId==='geo-worker'?(workers.add(s.targetId),cb()):original.attach(s,v,cb);
 h.chrome.debugger.detach=(s,cb)=>s.targetId==='geo-worker'?(workers.delete(s.targetId),cb()):original.detach(s,cb);
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{
  observed.push({s:{...s},m,p});
  const worker=s.targetId==='geo-worker'||['worker','shared_worker','service_worker'].includes(childTypes.get(s.sessionId));
  if(worker&&geo(m))return fail(h,JSON.stringify({code:-32601,message:`'${m}' wasn't found`}),cb);
  if(faults.method===m&&(!faults.match||faults.match(s)))return fail(h,faults.message||'实际能力拒绝',cb);
  if(s.targetId==='geo-worker')return cb({});
  return original.sendCommand(s,m,p,cb);
 };
 return {h,observed,workers,childTypes,faults};
}
async function save(h,applyOpenTabs=false){const s=await ask(h,{op:'snapshot'});s.config.timezoneConfig.timezone='Asia/Tokyo';return wire(h,{op:'commit',config:s.config,revision:s.revision,applyOpenTabs});}
test('GitHub同类直接Worker不适用定位不会把保存汇总为失败',async()=>{
 const {h,observed}=await setup(true);await h.run('scanUnattachedWorkerTargets()');await h.settle();
 const r=await save(h);assert.equal(r.status,'ok','不适用的Worker定位不应造成RUNTIME_APPLY_FAILED');
 assert.equal(h.session.applicationReport.rows[0].status,'synced');assert.notEqual(h.local.pendingApplication?.reason,'RUNTIME_APPLY_FAILED');
 assert.equal(observed.some(c=>c.s.targetId==='geo-worker'&&geo(c.m)),false,'初次扫描及保存同步都不能对Worker发送定位命令');
 assert.ok(observed.some(c=>c.s.targetId==='geo-worker'&&c.m==='Emulation.setTimezoneOverride'&&c.p.timezoneId==='Asia/Tokyo'));
 assert.ok(observed.some(c=>c.s.targetId==='geo-worker'&&c.m==='Emulation.setUserAgentOverride'));
 assert.ok(observed.some(c=>c.s.tabId===1&&!c.s.sessionId&&c.m==='Emulation.setGeolocationOverride'),'主页面仍配置定位');
 assert.deepEqual(h.reloads(),[],'仅保存不刷新');
});
for(const type of ['worker','shared_worker','service_worker'])test('附属 '+type+' 在初挂、保存及刷新中都不配置定位',async()=>{
 const {h,observed,childTypes}=await setup();childTypes.set('child-geo',type);
 h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:'child-geo',targetInfo:{type,url:'https://example.com/child.js'}});await h.settle();
 assert.equal(observed.some(c=>c.s.sessionId==='child-geo'&&geo(c.m)),false,'初挂不能调用Worker定位命令');
 assert.equal((await save(h)).status,'ok');
 assert.equal(await h.run('refreshDebuggerEnvironment({reload:false})'),1);
 assert.equal(observed.some(c=>c.s.sessionId==='child-geo'&&geo(c.m)),false,'重配置必须保留目标类型');
 if(type==='worker')assert.ok(observed.some(c=>c.s.sessionId==='child-geo'&&c.m==='Emulation.setTimezoneOverride'));
 else {assert.equal(observed.some(c=>c.s.sessionId==='child-geo'&&c.m.startsWith('Emulation.')),false);assert.ok(observed.some(c=>c.m==='Target.detachFromTarget'&&c.p.sessionId==='child-geo'));}
 assert.ok(observed.some(c=>c.s.sessionId==='child-geo'&&c.m==='Runtime.runIfWaitingForDebugger'));
 assert.deepEqual(h.reloads(),[]);
});

for(const type of [undefined,'page','iframe','other'])test('定位不适用不扩散到 '+String(type)+' 目标，set/clear真实错误仍保留',async()=>{
 const {h,observed,faults}=await setup();
 for(const location of [{latitude:1,longitude:2,accuracy:10},null]){
  const method=location?'Emulation.setGeolocationOverride':'Emulation.clearGeolocationOverride';faults.method=method;faults.message=JSON.stringify({code:-32601,message:`'${method}' wasn't found`});
  const result=await h.run(`configureDebuggerSession({tabId:1},{timezone:'UTC',locale:'en-US',browserAcceptLanguage:'',location:${JSON.stringify(location)}},{userAgent:'test',platform:'Win32'},${JSON.stringify({autoAttach:false,targetType:type})})`);
  assert.ok(result.some(m=>m.includes(method)&&m.includes('-32601')),'不能全局吞掉命令不存在');assert.ok(observed.some(c=>c.m===method));
 }
});
for(const type of ['worker','shared_worker','service_worker'])test(type+' 无位置时也不发送clearGeolocationOverride',async()=>{
 const {h,observed,childTypes}=await setup();childTypes.set('child-clear',type);
 const result=await h.run(`configureDebuggerSession({tabId:1,sessionId:'child-clear'},{timezone:'UTC',locale:'en-US',browserAcceptLanguage:'',location:null},{userAgent:'test',platform:'Win32'},{autoAttach:false,targetType:${JSON.stringify(type)}})`);
 assert.equal(result.length,0);assert.equal(observed.some(c=>geo(c.m)),false);
});
test('主页面真实定位错误仍使应用失败且不刷新',async()=>{
 const {h,faults}=await setup(true);await h.run('scanUnattachedWorkerTargets()');faults.method='Emulation.setGeolocationOverride';faults.match=s=>!s.sessionId&&!s.targetId;
 const r=await save(h,true);assert.equal(r.status,'error');assert.equal(r.saved,true);assert.equal(h.local.pendingApplication.reason,'RUNTIME_APPLY_FAILED');assert.equal(h.session.applicationReport.rows[0].status,'failed');assert.deepEqual(h.reloads(),[]);
});
test('Worker网络身份命令错误仍进入页面失败结果而非被定位豁免吞掉',async()=>{
 const {h,faults}=await setup(true);await h.run('scanUnattachedWorkerTargets()');faults.method='Network.setUserAgentOverride';faults.match=s=>s.targetId==='geo-worker';faults.message='worker timezone refused';
 const r=await save(h);assert.equal(r.status,'error');assert.equal(h.local.pendingApplication.reason,'RUNTIME_APPLY_FAILED');assert.match(h.run('debuggerStateByTab.get(1).message'),/worker timezone refused/);
});
test('附属类型在分离和主页面清理时移除，复用sessionId的iframe仍配置定位',async()=>{
 const {h,observed,childTypes}=await setup();childTypes.set('reuse','worker');
 h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:'reuse',targetInfo:{type:'worker',url:'https://example.com/a.js'}});await h.settle();
 assert.equal(h.run('childTargetTypesByTab.get(1).get("reuse")'),'worker');
 h.events.debugEvent({tabId:1},'Target.detachedFromTarget',{sessionId:'reuse'});assert.equal(h.run('childTargetTypesByTab.has(1)'),false);
 childTypes.set('reuse','iframe');observed.length=0;h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:'reuse',targetInfo:{type:'iframe',url:'https://example.com/frame'}});await h.settle();
 assert.ok(observed.some(c=>c.s.sessionId==='reuse'&&c.m==='Emulation.setGeolocationOverride'));
 h.run('clearDebuggerTabState(1)');assert.equal(h.run('childTargetTypesByTab.has(1)'),false);
});
test('真实侧栏处理器对Worker不误红，主页面失败仍红，恢复后可清待应用',async()=>{
 const {h,faults}=await setup(true);await h.run('scanUnattachedWorkerTargets()');assert.equal((await save(h)).status,'ok');
 const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();await h.settle();
 assert.match(u.elements.get('environment-state').textContent,/已连接/);
 faults.method='Emulation.setGeolocationOverride';faults.match=s=>!s.sessionId&&!s.targetId;const s=await ask(h,{op:'snapshot'});
 const failed=await wire(h,{op:'applyPending',revision:s.revision});assert.equal(failed.status,'error');await u.run('reloadConfiguration()');await u.run('status()');assert.match(u.elements.get('environment-state').textContent,/连接受阻|部分设置未应用/);
 delete faults.method;const current=await ask(h,{op:'snapshot'});assert.equal((await wire(h,{op:'applyPending',revision:current.revision})).status,'ok');assert.equal(h.local.pendingApplication,null);
 await u.run('reloadConfiguration()');await u.run('status()');assert.match(u.elements.get('environment-state').textContent,/已连接/);
});
