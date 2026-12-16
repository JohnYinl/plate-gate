const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
function jsFixture(){const h=harness();h.local.timezoneConfig={enabled:true,mode:'manual',timezone:'Asia/Kathmandu',nativeEnhancement:false};h.local.manualLocationConfig={enabled:true,latitude:35,longitude:139};return h;}
function send(h,sender,request){return new Promise(resolve=>h.events.message(request,sender,resolve));}
test('data HTML 子页只读时区，拒绝无效来源、失效文档和非网页父级',async()=>{
 const h=jsFixture();
 const child=sender(h,{url:'data:text/html,hello',origin:'null',frameId:4,documentId:'child',documentLifecycle:'active'});
 const frame={...child,parentFrameId:0,parentDocumentId:'parent'};
 const parent={documentId:'parent',documentLifecycle:'active',url:'https://example.com/a'};
 h.chrome.webNavigation.getFrame=async ({frameId})=>frameId===4?frame:parent;
 const read=extra=>send(h,{...child,...extra},{action:'ipgeoTimezoneRead'});
 const ok=await read({});
 assert.equal(ok.ok,true);assert.equal(ok.payload.timezone,'Asia/Kathmandu');
 assert.equal('latitude' in ok.payload,false);
 for(const invalid of [{id:'other'},{frameId:0},{documentId:'old'},{documentLifecycle:'cached'},{url:'data:text/plain,hello'}]){
  assert.equal((await read(invalid)).ok,false);
 }
 parent.documentId='changed';assert.equal((await read({})).ok,false);
 parent.documentId='parent';parent.url='chrome://settings';assert.equal((await read({})).ok,false);
});
function sender(h,extra={}){h.chrome.runtime.id='test';h.chrome.runtime.getURL=s=>'chrome-extension://test/'+s;return {id:'test',tab:{id:1,url:'https://example.com/a'},frameId:0,url:'https://example.com/a',documentId:'document-a',...extra};}
test('250 旧存储默认采用JS时区，原生增强需要显式开启',async()=>{
 const h=harness();delete h.local.timezoneConfig;assert.equal((await h.run('readConfiguration()')).config.timezoneConfig.nativeEnhancement,false);
 h.local.timezoneConfig={enabled:true,mode:'manual',timezone:'UTC'};assert.equal((await h.run('getEnvironmentProfile("example.com")')).nativeTimezoneEnhancement,false);
});
for(const version of [2,3,4])test('250 schema '+version+'严格迁移保留配置且关闭原生增强',async()=>{
 const h=jsFixture(),doc=await h.run('exportConfiguration()');doc.schemaVersion=version;delete doc.config.timezoneConfig.nativeEnhancement;
 if(version<4)delete doc.config.workerConfig;if(version===2)doc.config.proxyConfig={enabled:false,scheme:'http',host:'localhost',port:8080,bypassList:[]};
 const result=await wire(h,{op:'previewImport',text:JSON.stringify(doc)});assert.equal(result.status,'ok');assert.equal(result.preview.config.timezoneConfig.nativeEnhancement,false);assert.equal(result.preview.config.timezoneConfig.timezone,'Asia/Kathmandu');assert.equal(result.preview.config.workerConfig.sharedWorkerEnabled,false);
 doc.config.timezoneConfig.unexpected=true;assert.equal((await wire(h,{op:'previewImport',text:JSON.stringify(doc)})).status,'error');
});
test('250 schema5与schema4回退导出都只包含配置',async()=>{
 const h=jsFixture();h.local.timezoneConfig.nativeEnhancement=true;h.local.configRevision=9;
 const modern=(await wire(h,{op:'export'})).document,old=(await wire(h,{op:'exportLegacy'})).document;
 assert.equal(modern.schemaVersion,5);assert.equal(modern.config.timezoneConfig.nativeEnhancement,true);assert.equal(old.schemaVersion,4);assert.equal('nativeEnhancement' in old.config.timezoneConfig,false);assert.equal('revision' in modern,false);
 assert.equal((await wire(h,{op:'previewImport',text:JSON.stringify(old)})).status,'ok');
});
test('250 默认JS新会话不发送原生时区命令且定位继续配置',async()=>{
 const h=jsFixture(),calls=[],original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{calls.push(m);return original(s,m,p,cb);};
 const result=await h.run('ensureDebuggerAttached(1,{})');assert.equal(result.failures.length,0);assert.equal(calls.includes('Emulation.setTimezoneOverride'),false);assert.equal(calls.includes('Emulation.setGeolocationOverride'),true);
});
test('250 原生时区拒绝只缓存该能力，不拖垮定位和JS配置',async()=>{
 const h=jsFixture();h.local.timezoneConfig.nativeEnhancement=true;let count=0;const original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'){count++;h.chrome.runtime.lastError={message:JSON.stringify({code:-32000,message:'Timezone override is only available to trusted clients'})};cb();h.chrome.runtime.lastError=null;return;}return original(s,m,p,cb);};
 assert.equal((await h.run('ensureDebuggerAttached(1,{})')).failures.length,0);await h.run('ensureDebuggerAttached(1,{force:true})');assert.equal(count,1);
 const state=await h.run('getTimezoneRuntimeStatus(1)');assert.ok(state.warnings[0].includes('BROWSER_TRUST_RESTRICTED'));assert.equal(h.run('trustedOverrideRefusals.has("Emulation.setLocaleOverride")'),false);
 const payload=await h.run('timezonePayload(1)');assert.equal(payload.enabled,true);assert.equal(payload.nativeApplied,false);assert.equal(payload.timezone,'Asia/Kathmandu');
});
test('250 语言覆盖失败仍是真实错误，不被时区降级吞掉',async()=>{
 const h=jsFixture();h.local.languageConfig={enabled:true,language:'ja-JP',languages:['ja-JP'],acceptLanguage:'ja-JP'};const original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setLocaleOverride'){h.chrome.runtime.lastError={message:'Locale override is only available to trusted clients'};cb();h.chrome.runtime.lastError=null;return;}return original(s,m,p,cb);};
 assert.ok((await h.run('ensureDebuggerAttached(1,{})')).failures.some(x=>x.includes('Locale')));
});
test('250 内容脚本只读时区协议不泄漏坐标、语言及预设',async()=>{
 const h=jsFixture();h.local.locationPresets=[{name:'私有地点',latitude:1,longitude:2,timezone:'UTC'}];
 const result=await send(h,sender(h),{action:'ipgeoTimezoneRead'});assert.equal(result.ok,true);
 assert.deepEqual(Object.keys(result.payload).sort(),['enabled','nativeApplied','nativeEnhancement','nativeSettled','revision','sequence','timezone'].sort());assert.doesNotMatch(JSON.stringify(result.payload),/latitude|longitude|私有地点|languages/);
});
test('250 错误扩展身份和无标签消息不能读取时区',async()=>{
 const h=jsFixture();for(const bad of [sender(h,{id:'other'}),sender(h,{tab:null}),sender(h,{url:'chrome://settings',origin:'null'})])assert.equal((await send(h,bad,{action:'ipgeoTimezoneRead'})).ok,false);
});
test('250 网页不能借桥接消息调用配置写入或刷新',async()=>{
 const h=jsFixture(),before=JSON.stringify(h.local),from=sender(h);
 const reply=await send(h,from,{action:'v2',op:'enable',enabled:false,revision:0});assert.equal(reply.status,'error');assert.equal(JSON.stringify(h.local),before);assert.equal(h.reloads().length,0);
});
test('250 时区读取过程中配置改变拒绝旧快照',async()=>{
 const h=jsFixture(),get=h.chrome.storage.local.get;let held=false;
 h.chrome.storage.local.get=(keys,...args)=>{const captured=get(keys,...args);if(!held&&Array.isArray(keys)&&keys.includes('lastLocation')){held=true;h.local.configRevision=1;}return captured;};
 await assert.rejects(h.run('timezonePayload(1)'),/版本已变化/);
});
test('250 时区读取过程中导航拒绝旧目标',async()=>{
 const h=jsFixture(),get=h.chrome.tabs.get;let count=0;h.chrome.tabs.get=(...args)=>{if(++count===2)h.tabs.get(1).url='https://new.example/';return get(...args);};await assert.rejects(h.run('timezonePayload(1)'),/已导航/);
});
test('250 未完成的旧原生命令不能因新令牌覆盖而被视为稳定',async()=>{
 const h=jsFixture();h.local.timezoneConfig.nativeEnhancement=true;
 h.run('globalThis.oldOperation={tabId:1,pending:true};pendingTimezoneNativeOperations.add(oldOperation);timezoneNativeOperations.set("tab:1/root",{tabId:1,revision:0,timezone:"Asia/Kathmandu",pending:false,applied:true})');
 assert.equal((await h.run('timezonePayload(1)')).nativeSettled,false);
 h.run('oldOperation.pending=false;pendingTimezoneNativeOperations.delete(oldOperation)');assert.equal((await h.run('timezonePayload(1)')).nativeSettled,true);
});
test('250 断开时删除原生接管和警告状态且不复活迟到记录',async()=>{
 const h=jsFixture();h.run('timezoneNativeOperations.set("tab:1/root",{tabId:1,revision:0,timezone:"Asia/Kathmandu",applied:true});timezoneNativeWarnings.set("tab:1/root",{message:"测试"});forgetNativeOverrides({tabId:1})');assert.equal(h.run('timezoneNativeOperations.size'),0);assert.equal(h.run('timezoneNativeWarnings.size'),0);
});
test('250 状态查询只读缓存，不隐式执行页面检测',async()=>{
 const h=jsFixture();let calls=0;h.chrome.scripting.executeScript=()=>{calls++;throw Error('不应执行');};const state=await h.run('getTimezoneRuntimeStatus(1)');assert.equal(calls,0);assert.equal(state.mode,'waiting');assert.equal(state.firstReadProtected,false);
});
test('250 时区高级开关不启用独立Worker接管',async()=>{
 const h=jsFixture();const s=await wire(h,{op:'snapshot'});s.config.timezoneConfig.nativeEnhancement=true;await wire(h,{op:'commit',config:s.config,revision:0});assert.equal(h.local.workerConfig.sharedWorkerEnabled,false);assert.equal(h.run('workerTargetScanTimer'),null);
});
test('250 子frame回报不能冒充主frame时区已应用',async()=>{
 const h=jsFixture();await send(h,sender(h,{frameId:2}),{action:'ipgeoTimezoneObserved',snapshot:{mode:'js',revision:0,timezone:'Asia/Kathmandu',nativeTimezone:'UTC'}});const status=await h.run('getTimezoneRuntimeStatus(1)');assert.equal(status.mode,'waiting');assert.equal(status.frames.length,1);
});
test('250 配置变更后旧回报不被作为当前生效证据',async()=>{
 const h=jsFixture();await send(h,sender(h),{action:'ipgeoTimezoneObserved',snapshot:{mode:'js',revision:0,timezone:'Asia/Kathmandu',nativeTimezone:'UTC'}});assert.equal((await h.run('getTimezoneRuntimeStatus(1)')).mode,'js');h.local.configRevision=1;assert.equal((await h.run('getTimezoneRuntimeStatus(1)')).mode,'waiting');
});
test('250 真实侧栏原生增强开关保存且保持独立Worker关闭',async()=>{
 const h=jsFixture(),u=require('./ui-harness.cjs').uiHarness(h);await u.start();u.elements.get('timezone-native').checked=true;await u.elements.get('timezone-native').fire('change');await u.elements.get('save-environment').fire('click');await h.settle();assert.equal(h.local.timezoneConfig.nativeEnhancement,true);assert.equal(h.local.workerConfig.sharedWorkerEnabled,false);
});

test('短命 Worker 退出时解除父页等待，其他子连接仍应报告真实错误',async()=>{
 const h=jsFixture(),calls=[];
 h.chrome.debugger.sendCommand=(session,method,params,done)=>calls.push({session,done});
 h.run('attachedTabIds.add(1);childSessionsByTab.set(1,new Set(["gone","live"]))');
 const sync=h.run('syncExistingChild(1,"gone",{},{} )');
 const live=h.run('debuggerSendCommand({tabId:1,sessionId:"live"},"Target.setAutoAttach")');
 assert.equal(h.run('childCommandWaiters.size'),2);
 h.events.debugEvent({tabId:1},'Target.detachedFromTarget',{sessionId:'gone'});
 assert.equal((await sync).length,0);
 assert.equal(h.run('childCommandWaiters.size'),1);
 h.chrome.runtime.lastError={message:'live command denied'};
 calls.find(c=>c.session.sessionId==='live').done();
 h.chrome.runtime.lastError=null;
 await assert.rejects(live,/live command denied/);
 calls.find(c=>c.session.sessionId==='gone').done({});
 assert.equal(h.run('childCommandWaiters.size'),0);
 assert.equal(h.run('childSessionsByTab.get(1).has("live")'),true);
});

test('诊断回报不保存原生时区，即使旧脚本带上该字段',async()=>{
 const h=jsFixture();
 await send(h,sender(h),{action:'ipgeoTimezoneObserved',snapshot:{mode:'js',revision:0,timezone:'Asia/Kathmandu',nativeTimezone:'SYSTEM_PRIVATE'}});
 const status=await h.run('getTimezoneRuntimeStatus(1)');
 assert.equal(status.mode,'js');
 assert.doesNotMatch(JSON.stringify([status,h.run('[...timezoneObservations.values()]')]),/nativeTimezone|SYSTEM_PRIVATE/);
});
test('桥接只转发受限状态，拒绝旧序号、伪造增强与额外网页数据',async()=>{
 const window=new EventTarget(),messages=[];
 const payload={enabled:true,revision:2,sequence:33,timezone:'Asia/Kathmandu',nativeApplied:false};
 const chrome={runtime:{onMessage:{addListener(){}},async sendMessage(m){if(m.action==='ipgeoTimezoneRead')return {ok:true,payload};messages.push(m)}},storage:{onChanged:{addListener(){}}}};
 require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname,'../../src/timezone-bridge.js'),'utf8'),{window,CustomEvent,chrome,setTimeout(){}});
 await new Promise(resolve=>setImmediate(resolve));
 const emit=data=>window.dispatchEvent(new CustomEvent('__ipgeo_timezone_ack_v1',{detail:JSON.stringify(data)}));
 emit({sequence:31,mode:'js'});emit({sequence:33,mode:'engine'});emit({sequence:33,mode:'js',nativeTimezone:'private',timezone:'wrong',revision:999});
 assert.deepEqual(JSON.parse(JSON.stringify(messages)),[{action:'ipgeoTimezoneObserved',snapshot:{mode:'js',revision:2,timezone:'Asia/Kathmandu'}}]);
});
