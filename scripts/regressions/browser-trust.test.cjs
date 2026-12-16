const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness:H}=require('./runtime-harness.cjs');
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
function refusalWire(h){
 const original=h.chrome.debugger.sendCommand, calls=[], fault={trust:true};
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{
  calls.push({s,m,p});
  if(fault.trust&&['Emulation.setTimezoneOverride','Emulation.setLocaleOverride'].includes(m)){
   h.chrome.runtime.lastError={message:JSON.stringify({code:-32000,message:`${m.includes('Timezone')?'Timezone':'Locale'} override is only available to trusted clients`})};cb();h.chrome.runtime.lastError=null;return;
  }
  return original(s,m,p,cb);
 };
 return {calls,fault};
}
function manual(h){h.local.languageConfig={enabled:false,language:'en-US',languages:['en-US'],acceptLanguage:'en-US'};h.local.manualLocationConfig={enabled:true,latitude:35,longitude:139};h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};}

test('浏览器权限拒绝只探测一次，主页面和子目标仍配置其他能力并恢复运行',async()=>{
 const h=H();manual(h);const {calls}=refusalWire(h);
 const state=await h.run('ensureDebuggerAttached(1,{forceReload:true})');
 assert.equal(state.failures.length,0);assert.ok((await h.run('getTimezoneRuntimeStatus(1)')).warnings.some(x=>x.includes('BROWSER_TRUST_RESTRICTED')));assert.equal(h.reloads().length,1);
 assert.equal(calls.filter(c=>c.m==='Emulation.setTimezoneOverride').length,1);
 assert.equal(calls.filter(c=>c.m==='Emulation.setLocaleOverride').length,1);
 assert.ok(calls.some(c=>c.m==='Emulation.setGeolocationOverride'));
 h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:'blocked-child',targetInfo:{type:'iframe',url:'https://example.com/child'},waitingForDebugger:true});await h.settle();
 await h.run('ensureDebuggerAttached(1,{force:true,forceReload:true})');
 assert.equal(calls.filter(c=>c.m==='Emulation.setTimezoneOverride').length,1);
 assert.equal(calls.filter(c=>c.m==='Emulation.setLocaleOverride').length,1);
 assert.ok(calls.some(c=>c.s.sessionId==='blocked-child'&&c.m==='Runtime.runIfWaitingForDebugger'));
 assert.equal(h.reloads().length,1);
});

test('新会话关闭的语言覆盖不误红，关闭时区后可应用定位且不丢已保存配置',async()=>{
 const h=H();manual(h);const {calls}=refusalWire(h);
 await h.run('ensureDebuggerAttached(1,{forceReload:false})');
 const first=await wire(h,{op:'applyPending',revision:0});
 assert.equal(first.status,'ok');assert.notEqual(h.session.applicationReport.rows[0].status,'failed');assert.ok((await h.run('getTimezoneRuntimeStatus(1)')).warnings.length);
 const c=await h.run('readConfiguration()');c.config.timezoneConfig.enabled=false;
 const applied=await wire(h,{op:'commit',config:c.config,revision:c.revision,applyOpenTabs:true});
 assert.equal(applied.status,'ok');assert.equal(h.local.pendingApplication,null);
 assert.equal(h.local.timezoneConfig.timezone,'Asia/Tokyo');
 assert.equal(calls.filter(c=>c.m==='Emulation.setLocaleOverride').length,1);
 assert.equal(h.reloads().length,1);
 const u=require('./ui-harness.cjs').uiHarness(h);await u.start();await u.run('status()');
 assert.equal(u.elements.get('environment-state').textContent,'已连接');
});

test('已成功设置的覆盖清除失败必须保留失败，不能当成原生恢复',async()=>{
 const h=H();manual(h);const {fault}=refusalWire(h);fault.trust=false;
 await h.run('ensureDebuggerAttached(1,{})');fault.trust=true;h.local.timezoneConfig.enabled=false;
 const state=await h.run('ensureDebuggerAttached(1,{forceReload:true})');
 assert.match(state.message,/BROWSER_TRUST_RESTRICTED/);assert.equal(h.reloads().length,0);
});

test('后台重启后既有会话状态未知，拒绝清除仍报告失败',async()=>{
 const h=H();h.attached.add(1);h.run('attachedTabIds.add(1)');refusalWire(h);
 const state=await h.run('ensureDebuggerAttached(1,{})');
 assert.match(state.message,/BROWSER_TRUST_RESTRICTED/);assert.ok(state.failures.length>=2);
});

test('支持浏览器继续设置和清除时区及语言，清除后不残留覆盖状态',async()=>{
 const h=H();manual(h);h.local.languageConfig={enabled:true,language:'ja-JP',languages:['ja-JP'],acceptLanguage:'ja-JP'};
 const {calls,fault}=refusalWire(h);fault.trust=false;
 assert.equal((await h.run('ensureDebuggerAttached(1,{})')).failures.length,0);
 h.local.timezoneConfig.enabled=false;h.local.languageConfig.enabled=false;
 assert.equal((await h.run('ensureDebuggerAttached(1,{})')).failures.length,0);
 assert.ok(calls.some(c=>c.m==='Emulation.setTimezoneOverride'&&c.p.timezoneId==='Asia/Tokyo'));
 assert.ok(calls.some(c=>c.m==='Emulation.setTimezoneOverride'&&c.p.timezoneId===''));
 assert.ok(calls.some(c=>c.m==='Emulation.setLocaleOverride'&&c.p.locale===''));
 assert.equal(h.run('trustedOverrideRefusals.size'),0);
});

test('普通协议失败不进入权限缓存，下一次显式应用仍可恢复',async()=>{
 const h=H();manual(h);const original=h.chrome.debugger.sendCommand;let deny=true,count=0;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'){count++;if(deny){h.chrome.runtime.lastError={message:'实际临时失败'};cb();h.chrome.runtime.lastError=null;return;}}return original(s,m,p,cb);};
 assert.equal((await h.run('ensureDebuggerAttached(1,{})')).failures.length,0);assert.ok((await h.run('getTimezoneRuntimeStatus(1)')).warnings.length);
 deny=false;assert.equal((await h.run('ensureDebuggerAttached(1,{force:true})')).failures.length,0);
 assert.equal(count,2);assert.equal(h.run('trustedOverrideRefusals.size'),0);
});

test('侧栏区分权限硬限制，保留待应用并停止建议重挂',async()=>{
 const h=H();manual(h);h.local.languageConfig.enabled=true;refusalWire(h);await h.run('ensureDebuggerAttached(1,{})');
 await wire(h,{op:'applyPending',revision:0});
 const u=require('./ui-harness.cjs').uiHarness(h);await u.start();await u.run('status()');
 assert.match(u.elements.get('environment-state').textContent,/浏览器限制了部分功能/);
 assert.match(u.elements.get('effect-reason').textContent,/反复刷新无法解除限制/);
 assert.equal(u.elements.get('repair').disabled,true);assert.equal(h.local.pendingApplication.state,'error');
});

test('新建子会话无覆盖时可跳过已知拒绝的清除，旧子会话清理不污染同名新会话',async()=>{
 const h=H();manual(h);refusalWire(h);await h.run('ensureDebuggerAttached(1,{})');
 const event=()=>h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:'reuse',targetInfo:{type:'iframe',url:'https://example.com/frame'},waitingForDebugger:true});
 event();await h.settle();assert.equal(h.run('nativeOverrideState.has("tab:1/reuse")'),true);
 h.events.debugEvent({tabId:1},'Target.detachedFromTarget',{sessionId:'reuse'});assert.equal(h.run('nativeOverrideState.has("tab:1/reuse")'),false);
 h.local.timezoneConfig.enabled=false;event();await h.settle();
 h.run('clearDebuggerTabState(1)');assert.equal(h.run('nativeOverrideState.size'),0);
});

test('启用语言的权限拒绝不能被当成关闭语言，无论父子会话都保留失败',async()=>{
 const h=H();manual(h);h.local.languageConfig.enabled=true;refusalWire(h);
 const state=await h.run('ensureDebuggerAttached(1,{forceReload:true})');
 assert.ok(state.failures.some(x=>x.includes('Emulation.setLocaleOverride')));
 assert.equal(h.run('browserTrustRestriction(debuggerStateByTab.get(1)).only'),true);
 assert.equal(h.reloads().length,0);
});

test('权限限制与定位错误混合时仍保留普通错误的逐页重试资格',async()=>{
 const h=H();manual(h);refusalWire(h);const original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setGeolocationOverride'){h.chrome.runtime.lastError={message:'定位设置实际失败'};cb();h.chrome.runtime.lastError=null;return;}return original(s,m,p,cb);};
 await wire(h,{op:'applyPending',revision:0});
 const row=h.session.applicationReport.rows[0];
 assert.equal(row.reason,'CDP_APPLY_FAILED');assert.equal(row.retryable,true);
 assert.equal(h.local.pendingApplication.reason,'RUNTIME_APPLY_FAILED');
});

test('迟到的成功回调不能复活已清理的会话覆盖记录',async()=>{
 const h=H();manual(h);const original=h.chrome.debugger.sendCommand;let release;
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>{if(m==='Emulation.setTimezoneOverride'&&!release){release=()=>original(s,m,p,cb);return;}return original(s,m,p,cb);};
 const task=h.run('ensureDebuggerAttached(1,{})');await h.settle();assert.equal(typeof release,'function');
 h.run('clearDebuggerTabState(1)');release();await task;
 assert.equal(h.run('nativeOverrideState.size'),0);
});

test('2.8.0 commit and explicit apply preserve a settled locale refusal without retrying it',async()=>{
 const h=H();manual(h);refusalWire(h);
 const {config}=await h.run('readConfiguration()');config.languageConfig.enabled=true;
 for(const r of [{op:'commit',config,revision:0},{op:'applyPending',revision:1}]){
  const result=await wire(h,r);
  assert.equal(result.saved,true);assert.equal(result.status,'error');
  assert.equal(result.pendingApplication.reason,'BROWSER_TRUST_RESTRICTED');
  assert.equal(h.local.pendingApplication.reason,'BROWSER_TRUST_RESTRICTED');
  assert.equal(h.session.applicationReport.rows[0].retryable,false);
  assert.ok(!h.session.applicationReport.globalError);
 }
});
