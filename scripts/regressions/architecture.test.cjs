'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {harness}=require('./runtime-harness.cjs');
const src=file=>fs.readFileSync(path.join(__dirname,'../../src',file),'utf8');
const model=vm.runInNewContext(require('./module-fixture.cjs').fixtureSource('ui/status.js')+'\nRegionStatus');
const saved={enabled:true,revision:4,config:{timezoneConfig:{enabled:true},languageConfig:{enabled:true}}};
const state={mode:'cdp',status:'attached',inScope:true,timezoneRuntime:{mode:'js',revision:4}};

test('连接状态与显示文案无关，功能部分失败与完全受限分开',()=>{
 for(const message of ['已附加，部分子能力不可用: legacy','failed','无法连接']){
  assert.equal(model.project({...state,message},saved).connection,'CONNECTED');
 }
 assert.equal(model.project({...state,failures:['x']},saved).connection,'PARTIAL');
 const limited=model.project({...state,browserRestriction:{restricted:true,only:true}},saved);
 assert.equal(limited.connection,'LIMITED');
 assert.equal(limited.repair,false);
 assert.equal(limited.timezone,'SCRIPT');
});
test('切换配置后旧回执不能确认新时区，站点排除优先于运行状态',()=>{
 assert.equal(model.project(state,{...saved,revision:5}).timezone,'STALE');
 assert.equal(model.project({...state,inScope:false},saved).timezone,'OFF');
 assert.equal(model.project({...state,excludedRules:['example.com']},saved).repair,false);
 assert.equal(model.project({...state,status:'attaching'},saved).connection,'CONNECTING');
 assert.equal(model.project({...state,status:'stale'},saved).connection,'STALE');
});
test('检测状态与连接状态独立，语言列表未知不能标为一致',()=>{
 const result={configured:{timezone:'UTC'},matches:{timezone:false,language:true,languages:null}};
 assert.equal(model.measurement(result,'timezone',saved,state),'MISMATCH');
 assert.equal(model.measurement(result,'language',saved,state),'UNKNOWN');
 assert.equal(model.measurement(result,'timezone',saved,{...state,privateHost:true}),'INAPPLICABLE');
});
test('子连接使用相同编号重新登记后，前一任务必须失效',()=>{
 const h=harness();
 const previous=h.run('ChildSessions.register(1,"same","worker")');
 const sibling=h.run('ChildSessions.register(2,"same","worker")');
 h.run('ChildSessions.release(1,"same")');
 const next=h.run('ChildSessions.register(1,"same","iframe")');
 assert.equal(previous(),false);assert.equal(next(),true);
 h.run('ChildSessions.clear(1)');
 assert.equal(next(),false);assert.equal(sibling(),true);
 assert.equal(h.run('childTargetTypesByTab.has(1)'),false);
});
test('清理整页时取消全部子连接等待，不取消其他标签的命令',async()=>{
 const h=harness(),callbacks=[];
 h.chrome.debugger.sendCommand=(s,m,p,cb)=>callbacks.push(cb);
 h.run('ChildSessions.register(1,"a","worker");ChildSessions.register(1,"b","iframe");ChildSessions.register(2,"a","worker")');
 const calls=h.run('[[1,"a"],[1,"b"],[2,"a"]].map(([tabId,sessionId])=>debuggerSendCommand({tabId,sessionId},"Runtime.evaluate"))');
 const done=Promise.allSettled(calls);
 h.run('ChildSessions.clear(1)');
 assert.equal(h.run('childCommandWaiters.size'),1);
 callbacks[2]({});const results=await done;
 assert.deepEqual(results.map(r=>r.status),['rejected','rejected','fulfilled']);
 assert.ok(results.slice(0,2).every(r=>r.reason.staleAttachment));
 assert.equal(h.run('childCommandWaiters.size'),0);
});
test('网页只收到白名单字段，成功后停止启动重试，配置变化仍刷新',async()=>{
 const window=new EventTarget(),timers=[],events=[];
 let reads=0,observations=0,change;
 const chrome={runtime:{onMessage:{addListener(){}},async sendMessage(m){
  if(m.action==='ipgeoTimezoneRead')return {ok:true,payload:{sequence:++reads,revision:reads,enabled:true,timezone:'UTC',privateField:'secret',coordinates:[1,2]}};
  observations++;return {ok:true};
 }},storage:{onChanged:{addListener(f){change=f}}}};
 window.addEventListener('__ipgeo_timezone_settings_v1',event=>{
  const p=JSON.parse(event.detail);events.push(p);
  const ack=()=>window.dispatchEvent(new CustomEvent('__ipgeo_timezone_ack_v1',{detail:JSON.stringify({sequence:p.sequence,mode:'js'})}));
  ack();ack();
 });
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 vm.runInNewContext(src('timezone-bridge.js'),{chrome,window,CustomEvent,setTimeout:f=>timers.push(f)});
 await settle();
 for(const timer of timers){timer();await settle();}
 assert.equal(reads,1);assert.equal(observations,1);
 assert.deepEqual(Object.keys(events[0]).sort(),['enabled','nativeApplied','nativeEnhancement','nativeSettled','revision','sequence','timezone']);
 change({configRevision:{}},'local');await settle();
 assert.equal(events.length,2);assert.equal(observations,2);
 assert.equal(events[1].revision,2);
});
