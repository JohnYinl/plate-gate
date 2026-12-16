const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness:H}=require('./runtime-harness.cjs');
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
async function setup(){
 const h=H();
 h.local.languageConfig={enabled:true,language:'de-DE',languages:['de-DE','de'],acceptLanguage:'de-DE,de;q=0.9'};
 h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'America/New_York'};
 await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');await h.settle();
 const calls=[],original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{calls.push({s:{...s},m,p});return original(s,m,p,cb);};
 return {h,calls};
}
function emit(h,type,url,source={tabId:1},sessionId='new-child',extra={}){
 h.events.debugEvent(source,'Target.attachedToTarget',{sessionId,waitingForDebugger:true,targetInfo:{targetId:'native-child',type,url,...extra}});
}
function configuredBeforeResume(calls,id){
 const child=calls.filter(c=>c.s.sessionId===id),resume=child.findIndex(c=>c.m==='Runtime.runIfWaitingForDebugger');
 assert.ok(resume>=0,'新目标必须恢复执行');
 for(const method of ['Emulation.setTimezoneOverride','Emulation.setLocaleOverride','Emulation.setUserAgentOverride','Network.setUserAgentOverride']){
  assert.ok(child.findIndex(c=>c.m===method)>=0&&child.findIndex(c=>c.m===method)<resume,`${method} 必须先于首脚本恢复`);
 }
 assert.ok(child.some(c=>c.m==='Emulation.setUserAgentOverride'&&c.p.acceptLanguage==='de-DE,de'));
 assert.equal(calls.some(c=>c.m==='Target.detachFromTarget'&&c.p.sessionId===id),false);
}
test('coverage: 已接管父页的新生空URL iframe在首脚本恢复前配置',async()=>{
 const {h,calls}=await setup();emit(h,'iframe','');await h.settle();
 configuredBeforeResume(calls,'new-child');
 assert.equal(h.run('childTargetTypesByTab.get(1).get("new-child")'),'iframe');
 assert.deepEqual(h.reloads(),[]);
});
test('coverage: 父页已离开作用范围时空URL子目标恢复并安全脱离不登记',async()=>{
 const {h,calls}=await setup();h.local.extensionEnabled=false;
 emit(h,'iframe','');await h.settle();
 assert.ok(calls.some(c=>c.m==='Runtime.runIfWaitingForDebugger'&&c.s.sessionId==='new-child'));
 assert.ok(calls.some(c=>c.m==='Target.detachFromTarget'&&c.p.sessionId==='new-child'),'作用范围外必须脱离');
 assert.equal(h.run('childSessionsByTab.get(1)?.has("new-child")')||false,false);
 assert.equal(calls.some(c=>c.s.sessionId==='new-child'&&c.m.startsWith('Emulation.')),false);
});

test('coverage: 合法父session的blob Dedicated在首脚本前配置且仅保存同步',async()=>{
 const {h,calls}=await setup();emit(h,'worker','blob:https://example.com/uuid');await h.settle();
 configuredBeforeResume(calls,'new-child');
 assert.equal(calls.some(c=>c.s.sessionId==='new-child'&&/GeolocationOverride/.test(c.m)),false);
 const s=await wire(h,{op:'snapshot'});s.config.languageConfig={enabled:true,language:'fr-FR',languages:['fr-FR','fr'],acceptLanguage:'fr-FR,fr;q=0.9'};
 calls.length=0;assert.equal((await wire(h,{op:'commit',config:s.config,revision:s.revision,applyOpenTabs:false})).status,'ok');
 assert.ok(calls.some(c=>c.s.sessionId==='new-child'&&c.m==='Emulation.setUserAgentOverride'&&c.p.acceptLanguage==='fr-FR,fr'));
 assert.deepEqual(h.reloads(),[]);
});

test('coverage: 合法嵌套父session的data Dedicated语言在首脚本前配置',async()=>{
 const {h,calls}=await setup();emit(h,'worker','https://example.com/parent.js',{tabId:1},'parent');await h.settle();calls.length=0;
 emit(h,'worker','data:text/javascript,postMessage(1)',{tabId:1,sessionId:'parent'});await h.settle();
 configuredBeforeResume(calls,'new-child');
 assert.equal(calls.some(c=>c.s.sessionId==='new-child'&&/GeolocationOverride/.test(c.m)),false);
});

test('coverage: 未知嵌套父session的受限子目标在真实父session安全脱离',async()=>{
 const {h,calls}=await setup();emit(h,'iframe','chrome-extension://foreign/frame',{tabId:1,sessionId:'unknown-parent'});await h.settle();
 const detach=calls.find(c=>c.m==='Target.detachFromTarget');assert.equal(detach?.s.sessionId,'unknown-parent');
 assert.equal(calls.some(c=>c.m.startsWith('Emulation.')),false);
});

test('coverage: 新生iframe网络身份命令拒绝进入父页错误并保持可恢复执行',async()=>{
 const {h,calls}=await setup(),original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{
  if(s.sessionId==='new-child'&&m==='Network.setUserAgentOverride'){
   h.chrome.runtime.lastError={message:'child timezone refused'};cb();h.chrome.runtime.lastError=null;return;
  }
  return original(s,m,p,cb);
 };
 emit(h,'iframe','');await h.settle();
 assert.equal(h.run('debuggerStateByTab.get(1).status'),'error');
 assert.match(h.run('debuggerStateByTab.get(1).message'),/child timezone refused/);
 assert.equal(h.local.pendingApplication?.reason,'RUNTIME_APPLY_FAILED');
 assert.ok(calls.some(c=>c.s.sessionId==='new-child'&&c.m==='Runtime.runIfWaitingForDebugger'));
 // Keep the unique suite inventory stable; extend this existing failure contract.
 for(const clearFails of [false,true])await lateChildFailureAfterClose(clearFails);
 await lateChildProfileRevision();
 await freshChildFailurePreservesTransition();
 await childDetachDuringErrorRead();
});

async function freshChildFailurePreservesTransition(){
 const {h}=await setup();
 const s=await wire(h,{op:'snapshot'});s.config.timezoneConfig.timezone='Asia/Tokyo';
 assert.equal((await wire(h,{op:'commit',config:s.config,revision:s.revision,applyOpenTabs:false})).status,'ok');
 const previousPending=structuredClone(h.local.pendingApplication);
 h.chrome.privacy.network.webRTCIPHandlingPolicy.set=h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(_p,cb)=>{
  h.chrome.runtime.lastError={message:'privacy policy refused'};cb();h.chrome.runtime.lastError=null;
 };
 assert.equal((await wire(h,{op:'enable',enabled:true,revision:1})).status,'error');
 const pending=structuredClone(h.local.pendingApplication);
 assert.equal(pending.reason,'EXTENSION_TRANSITION_FAILED');assert.deepEqual(pending.previousPending,previousPending);
 const send=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{
  if(s.sessionId==='new-child'&&m==='Network.setUserAgentOverride'){
   h.chrome.runtime.lastError={message:'fresh child refusal'};cb();h.chrome.runtime.lastError=null;return;
  }
  return send(s,m,p,cb);
 };
 emit(h,'iframe','');await h.settle();
 assert.match(h.run('debuggerStateByTab.get(1).message'),/fresh child refusal/);
 assert.deepEqual(h.local.pendingApplication,pending,'fresh capability error must retain the real transition and nested page pending');
}

async function childDetachDuringErrorRead(){
 for(const readToHold of [1,2]){
  const {h}=await setup(),send=h.chrome.debugger.sendCommand,get=h.chrome.storage.local.get;
  let armed=false,reads=0,release;
  h.chrome.debugger.sendCommand=(s,m,p,cb)=>{
   if(s.sessionId==='new-child'&&m==='Network.setUserAgentOverride'){
    h.chrome.runtime.lastError={message:'detached child refusal'};cb();h.chrome.runtime.lastError=null;return;
   }
   if(s.sessionId==='new-child'&&m==='Runtime.runIfWaitingForDebugger')armed=true;
   return send(s,m,p,cb);
  };
  h.chrome.storage.local.get=(keys,...args)=>{
   if(armed&&Array.isArray(keys)&&keys.includes('pendingApplication')&&++reads===readToHold){
    const captured=get(keys,...args);return new Promise(resolve=>{release=async()=>resolve(await captured);});
   }
   return get(keys,...args);
  };
  emit(h,'iframe','');await h.settle();assert.equal(typeof release,'function');
  const state=JSON.stringify(h.run('debuggerStateByTab.get(1)'));
  h.events.debugEvent({tabId:1},'Target.detachedFromTarget',{sessionId:'new-child'});
  await release();await h.settle();
  assert.equal(JSON.stringify(h.run('debuggerStateByTab.get(1)')),state);
  assert.equal(h.local.pendingApplication,undefined);
 }
}

async function lateChildProfileRevision(){
 const {h}=await setup(),get=h.chrome.storage.local.get;let release,held=false;
 h.chrome.storage.local.get=(keys,...args)=>{
  if(!held&&Array.isArray(keys)&&keys.includes('lastLocation')&&keys.includes('timezoneConfig')){
   held=true;const captured=get(keys,...args);return new Promise(resolve=>{release=async()=>resolve(await captured);});
  }
  return get(keys,...args);
 };
 emit(h,'iframe','');await h.settle();assert.equal(typeof release,'function');
 const s=await wire(h,{op:'snapshot'});s.config.timezoneConfig.timezone='Asia/Tokyo';
 assert.equal((await wire(h,{op:'commit',config:s.config,revision:s.revision,applyOpenTabs:false})).status,'ok');
 const pending=structuredClone(h.local.pendingApplication),state=JSON.stringify(h.run('debuggerStateByTab.get(1)'));
 const send=h.chrome.debugger.sendCommand;let failedTimezone;
 h.chrome.debugger.sendCommand=(session,m,p,cb)=>{
  if(session.sessionId==='new-child'&&m==='Emulation.setTimezoneOverride')failedTimezone=p.timezoneId;
  if(session.sessionId==='new-child'&&m==='Network.setUserAgentOverride'){
   h.chrome.runtime.lastError={message:'old profile refusal'};cb();h.chrome.runtime.lastError=null;return;
  }
  return send(session,m,p,cb);
 };
 await release();await h.settle();
 assert.equal(failedTimezone,'America/New_York','held profile is genuinely the old storage snapshot');
 assert.equal(h.local.configRevision,1);
 assert.deepEqual(h.local.pendingApplication,pending,'old profile failure must not impersonate the new revision');
 assert.equal(JSON.stringify(h.run('debuggerStateByTab.get(1)')),state,'stale failure must not replace current debugger state');
}

async function lateChildFailureAfterClose(clearFails){
 const {h}=await setup(),send=h.chrome.debugger.sendCommand,get=h.chrome.storage.local.get;
 let armed=false,release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{
  if(s.sessionId==='new-child'&&m==='Network.setUserAgentOverride'){
   h.chrome.runtime.lastError={message:'late child timezone refused'};cb();h.chrome.runtime.lastError=null;return;
  }
  if(s.sessionId==='new-child'&&m==='Runtime.runIfWaitingForDebugger')armed=true;
  return send(s,m,p,cb);
 };
 h.chrome.storage.local.get=(keys,...args)=>{
  if(armed&&Array.isArray(keys)&&keys.includes('pendingApplication')){
   armed=false;const captured=get(keys,...args);
   return new Promise(resolve=>{release=async()=>resolve(await captured);});
  }
  return get(keys,...args);
 };
 emit(h,'iframe','');await h.settle();assert.equal(typeof release,'function');
 if(clearFails)h.chrome.privacy.network.webRTCIPHandlingPolicy.clear=(_p,cb)=>{
  h.chrome.runtime.lastError={message:'privacy clear refused'};cb();h.chrome.runtime.lastError=null;
 };
 const closing=wire(h,{op:'enable',enabled:false,revision:0});await h.settle();
 // Old code completes the close while its stale read is held. Serialized code
 // waits, but must finish after release, without a child-resume/queue deadlock.
 await release();const result=await closing;await h.settle();
 assert.equal(result.status,clearFails?'error':'ok');
 assert.equal(h.local.extensionEnabled,false);assert.equal(h.local.configRevision,1);
 assert.equal(h.run('childSessionsByTab.get(1)?.has("new-child")')||false,false);
 assert.equal(h.run('debuggerStateByTab.get(1)?.message')?.includes('late child timezone refused')||false,false);
 if(clearFails){
  assert.equal(h.local.pendingApplication.reason,'EXTENSION_TRANSITION_FAILED');
  assert.equal(h.local.pendingApplication.revision,1);
  const {uiHarness}=require('./ui-harness.cjs'),u=uiHarness(h);await u.start();await h.settle();
  assert.equal(u.elements.get('apply-pending').disabled,false,'saved-off transition retry must remain reachable');
 }else assert.equal(h.local.pendingApplication,null,'successful close must not resurrect the old child error');
}


test('coverage: 语言关闭仅保存保留pending并明确languages需刷新不冒充原生恢复',async()=>{
 const {h,calls}=await setup();emit(h,'worker','blob:https://example.com/uuid');await h.settle();
 const s=await wire(h,{op:'snapshot'});s.config.languageConfig.enabled=false;calls.length=0;
 assert.equal((await wire(h,{op:'commit',config:s.config,revision:s.revision,applyOpenTabs:false})).status,'ok');
 assert.ok(h.local.pendingApplication);assert.deepEqual(h.reloads(),[]);
 assert.ok(h.session.pendingConfigTabs.some(([id,url])=>id===1&&url==='https://example.com/a'));
 for(const id of [undefined,'new-child'])assert.ok(calls.some(c=>c.s.sessionId===id&&c.m==='Emulation.setUserAgentOverride'&&c.p.acceptLanguage===''),'清空覆盖由浏览器生成请求头，不强写原生列表');
 const {uiHarness}=require('./ui-harness.cjs'),u=uiHarness(h);await u.start();await h.settle();
 assert.match(u.elements.get('pending').textContent,/旧语言.*刷新/);
 assert.equal(u.elements.get('apply-pending').disabled,false);
 await h.update({status:'complete'});h.events.activated({tabId:1});await h.settle();assert.deepEqual(h.reloads(),[]);
});

test('coverage: 语言关闭显式应用刷新拒绝保留pending，UI重试仅请求安全刷新不伪造实测',async()=>{
 const {h,calls}=await setup();const s=await wire(h,{op:'snapshot'});s.config.languageConfig.enabled=false;
 await wire(h,{op:'commit',config:s.config,revision:s.revision,applyOpenTabs:false});
 const {uiHarness}=require('./ui-harness.cjs'),u=uiHarness(h);await u.start();await h.settle();
 h.failReload=true;await u.elements.get('apply-pending').click();await h.settle();
 assert.equal(h.local.pendingApplication.reason,'RUNTIME_APPLY_FAILED');assert.deepEqual(h.reloads(),[]);
 assert.equal(u.elements.get('apply-pending').disabled,false);
 h.failReload=false;await u.elements.get('apply-pending').click();await h.settle();
 assert.equal(h.reloads().length,1);assert.equal(h.local.pendingApplication,null);
 assert.equal(h.session.applicationReport.rows[0].status,'reload-requested');
 assert.equal(calls.some(c=>c.m==='Runtime.evaluate'&&/Object.defineProperty/.test(c.p.expression||'')),false);
 assert.equal(calls.filter(c=>/setUserAgentOverride$/.test(c.m)).slice(-2).every(c=>c.p.acceptLanguage===''),true);
});

test('coverage: 初挂配置等待期间原生detach不复活子session且不继续配置',async()=>{
 const {h,calls}=await setup(),original=h.chrome.tabs.get;let release;
 h.chrome.tabs.get=(...args)=>new Promise(resolve=>{release=()=>resolve({...h.tabs.get(1)});});
 emit(h,'iframe','');assert.equal(typeof release,'function');
 h.events.debugEvent({tabId:1},'Target.detachedFromTarget',{sessionId:'new-child'});
 h.chrome.tabs.get=original;release();await h.settle();
 assert.equal(h.run('childSessionsByTab.get(1)?.has("new-child")')||false,false,'原生已分离不可重新登记');
 assert.equal(calls.some(c=>c.s.sessionId==='new-child'&&c.m.startsWith('Emulation.')),false);
});

test('coverage: 配置飞行中原生detach后晚回包不能再resume或污染父页',async()=>{
 const {h,calls}=await setup(),original=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(s.sessionId==='new-child'&&m==='Emulation.setTimezoneOverride'){release=cb;return;}return original(s,m,p,cb);};
 emit(h,'iframe','');await h.settle();assert.equal(typeof release,'function');
 h.events.debugEvent({tabId:1},'Target.detachedFromTarget',{sessionId:'new-child'});calls.length=0;
 h.chrome.runtime.lastError={message:'late refusal'};release();h.chrome.runtime.lastError=null;await h.settle();
 assert.equal(calls.some(c=>c.s.sessionId==='new-child'),false,'已原生分离的session不能继续发命令');
 assert.equal(h.run('debuggerStateByTab.get(1).status'),'attached');assert.equal(h.local.pendingApplication,undefined);
});

test('coverage: 空URL和blob/data不扩散到未知父session、扩展或非Dedicated目标',async()=>{
 for(const [type,url,source,extra,waiting] of [
  ['iframe','',{tabId:1,sessionId:'unmanaged'},{},true],
  ['other','',{tabId:1},{},true],
  ['iframe','',{tabId:1},{extensionId:'foreign'},true],
  ['iframe','',{tabId:1},{},false],
  ['worker','data:text/javascript,0',{tabId:1,sessionId:'unmanaged'},{},true],
  ['worker','blob:chrome-extension://foreign/uuid',{tabId:1},{},true],
  ['worker','data:text/javascript,0',{tabId:1},{extensionId:'foreign'},true],
  ['shared_worker','data:text/javascript,0',{tabId:1},{},true],
  ['iframe','devtools://devtools/bundled/inspector.html',{tabId:1},{},true],
 ]){
  const {h,calls}=await setup();
  h.events.debugEvent(source,'Target.attachedToTarget',{sessionId:'denied',waitingForDebugger:waiting,targetInfo:{type,url,...extra}});await h.settle();
  assert.equal(calls.some(c=>c.s.sessionId==='denied'&&c.m.startsWith('Emulation.')),false,JSON.stringify([type,url,source,extra,waiting]));
  assert.ok(calls.some(c=>c.s.sessionId==='denied'&&c.m==='Runtime.runIfWaitingForDebugger'));
  assert.ok(calls.some(c=>c.m==='Target.detachFromTarget'&&c.p.sessionId==='denied'));
  assert.equal(h.run('childSessionsByTab.get(1)?.has("denied")')||false,false);
 }
});

test('coverage: 回放原生空URL iframe与既有blob/data Dedicated事件参数',async()=>{
 const events=require('../../tests/fixtures/native-events.json');
 for(const event of events){
  const {h,calls}=await setup();
  // Only translate the isolated browser tab ID to this harness's owned tab.
  h.events.debugEvent({...event.source,tabId:1},event.event,structuredClone(event.params));await h.settle();
  configuredBeforeResume(calls,event.params.sessionId);
 }
});
test('coverage: blob/data语言命令真实失败仍阻断仅保存并支持显式应用重试',async()=>{
 for(const url of ['blob:https://example.com/uuid','data:text/javascript,0']){
  const {h,calls}=await setup();emit(h,'worker',url);await h.settle();
  const original=h.chrome.debugger.sendCommand;
  h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(s.sessionId==='new-child'&&m==='Emulation.setUserAgentOverride'){h.chrome.runtime.lastError={message:'worker language refused'};cb();h.chrome.runtime.lastError=null;return;}return original(s,m,p,cb);};
  const s=await wire(h,{op:'snapshot'});s.config.languageConfig.enabled=false;
  const failed=await wire(h,{op:'commit',config:s.config,revision:s.revision,applyOpenTabs:false});
  assert.equal(failed.status,'error');assert.equal(failed.saved,true);assert.equal(h.local.pendingApplication.reason,'RUNTIME_APPLY_FAILED');assert.deepEqual(h.reloads(),[]);
  assert.equal(h.session.applicationReport.rows[0].status,'failed');assert.match(h.run('debuggerStateByTab.get(1).message'),/worker language refused/);
  h.chrome.debugger.sendCommand=original;
  const now=await wire(h,{op:'snapshot'});assert.equal((await wire(h,{op:'applyPending',revision:now.revision})).status,'ok');
  assert.equal(h.local.pendingApplication,null);assert.equal(h.reloads().length,1);
 }
});
