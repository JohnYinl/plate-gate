'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs/promises'),path=require('node:path');
const {sleep,until}=require('./cdp-client.cjs');
module.exports=async function soak({cdp,loaded,origin,other,entry,reportDir,bgSession,check}){
 const started=Date.now(),duration=30*60000;
 const elapsed=()=>Math.round((Date.now()-started)/1000);
 const url='chrome-extension://'+loaded.id+'/background.js';
 const worker=async()=> (await cdp.call('Target.getTargets')).targetInfos.find(t=>t.type==='service_worker'&&t.url===url);
 const log=entry.samples=[];
 const samplePath=path.join(reportDir,'samples.json');
 const save=async row=>{
  log.push({s:elapsed(),...row});
  await fs.writeFile(samplePath,JSON.stringify(log,null,2));
  console.log(elapsed(),row.phase,row.round,row.pages,row.attached,row.workerHeapKiB,row.privateMiB);
 };
 const attach=async id=>(await cdp.call('Target.attachToTarget',{targetId:id,flatten:true})).sessionId;
 const detach=sessionId=>cdp.call('Target.detachFromTarget',{sessionId});
 const close=async targetId=>{assert.ok((await cdp.call('Target.closeTarget',{targetId})).success)};
 const create=async url=>(await cdp.call('Target.createTarget',{url,background:true})).targetId;
 const evalAt=(id,s)=>cdp.evaluate(s,id);
 const processMemory=async()=>{
  const ids=(await cdp.call('SystemInfo.getProcessInfo')).processInfo.map(p=>p.id).filter(n=>Number.isSafeInteger(n)&&n>0);
  assert.ok(ids.length);
  const cmd='$p=Get-Process -Id '+ids.join(',')+' -ErrorAction SilentlyContinue;[pscustomobject]@{privateMiB=[math]::Round(($p|Measure-Object PrivateMemorySize64 -Sum).Sum/1MB,1);workingMiB=[math]::Round(($p|Measure-Object WorkingSet64 -Sum).Sum/1MB,1);processes=$p.Count}|ConvertTo-Json -Compress';
  return JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],{windowsHide:true,encoding:'utf8',timeout:15000}).trim());
 };
 const settings={manualLocationConfig:{enabled:true,latitude:35,longitude:139},timezoneConfig:{enabled:true,mode:'manual',timezone:'Asia/Tokyo',nativeEnhancement:false},languageConfig:{enabled:false,language:'en-US',languages:['en-US'],acceptLanguage:'en-US'},extensionEnabled:true,configRevision:41};
 await evalAt(bgSession,'chrome.storage.local.set('+JSON.stringify(settings)+')');
 await detach(bgSession);
 // A passive extension document is only used for the same aggregate snapshot as the UI.
 const control=await create('chrome-extension://'+loaded.id+'/README.md');
 const controlSid=await attach(control);
 const counters=async()=>evalAt(controlSid,"chrome.runtime.sendMessage({action:'v2',op:'diagnosticSnapshot'}).then(r=>r.snapshot.resources)");
 await until(async()=>!!(await counters()),'资源计数器可用');
 // No requests or attached extension documents while observing natural idle.
 await detach(controlSid);
 const resources=async()=>{
   const sid=await attach(control);
   try{return await evalAt(sid,"chrome.runtime.sendMessage({action:'v2',op:'diagnosticSnapshot'}).then(r=>r.snapshot.resources)")}
   finally{await detach(sid)}
 };
 async function record(phase,round,count){
  const w=await until(worker,'后台已启动');
  const sid=await attach(w.targetId);
  try{
   let last;
   const state=await until(async()=>{
    const data=await evalAt(sid,`(async()=>{
     const t=(await chrome.debugger.getTargets()).filter(x=>x.type==='page'&&/^http:\\/\\/(timezone|frame)-compat\\.test:/.test(x.url));
     const s=await chrome.storage.local.get(['configRevision','timezoneConfig']);
     const committed=(await chrome.tabs.query({})).filter(x=>t.some(y=>y.tabId===x.id)&&x.status==='complete'&&x.url&&!x.pendingUrl).length;
     return {committed,pages:t.length,attached:t.filter(x=>x.attached).length,revision:s.configRevision,configured:s.timezoneConfig?.timezone}
    })()`);
    last=data;
    return data.pages===count&&data.committed===count&&data.attached===count&&data;
   },phase+' 对照浏览器目标数量',20000).catch(async error=>{
    entry.failure={phase,round,count,last};
    try{
     const tabs=await evalAt(sid,"chrome.tabs.query({}).then(t=>t.map(({id,status,url,pendingUrl,discarded})=>({id,status,url,pendingUrl,discarded})))");
     const targets=await evalAt(sid,"chrome.debugger.getTargets().then(t=>t.filter(x=>x.type==='page'))");
     Object.assign(entry.failure,{tabs,targets,counters:await resources()});
     const view=await attach(control);
     try{entry.failure.states=await Promise.all(tabs.filter(t=>/^http:/.test(t.url)).map(t=>evalAt(view,'chrome.runtime.sendMessage('+JSON.stringify({action:'v2',op:'status',tabId:t.id,url:t.url})+')')))}
     finally{await detach(view)}
    }catch(e){entry.failure.details=e.message}
    throw error;
   });
   assert.equal(state.configured,'Asia/Tokyo');assert.equal(state.revision,41);
   const heap=async()=>Math.round((await cdp.call('Runtime.getHeapUsage',{},sid)).usedSize/1024);
   const counters=await resources();
   const workerHeapKiB=await heap();
   let retainedKiB=null;
   if(phase==='released'||phase==='baseline'||phase==='checkpoint'){
    await cdp.call('HeapProfiler.collectGarbage',{},sid);retainedKiB=await heap();
   }
   await save({phase,round,...state,counters,workerHeapKiB,retainedKiB,...await processMemory()});
   assert.equal(counters.connections,count);
   if(phase==='released'){
    for(const [key,n] of Object.entries(counters))if(key!=='reloadGuards')assert.equal(n,0,'关闭后残留 '+key);
    assert.ok(counters.reloadGuards<=log[0].counters.reloadGuards,'刷新标记未释放');
   }
  }finally{await detach(sid)}
 }
 const open=async(round,i)=>create((i%2?other:origin)+'/bench?r='+round+'&i='+i);
 async function verifyPage(id){
  const sid=await attach(id);
  try{
   await until(()=>evalAt(sid,"document.readyState==='complete'&&Intl.DateTimeFormat().resolvedOptions().timeZone==='Asia/Tokyo'"),'东京时区送达').catch(async error=>{entry.pageFailure=await evalAt(sid,"({url:location.href,ready:document.readyState,zone:Intl.DateTimeFormat().resolvedOptions().timeZone})");throw error});
  }finally{await detach(sid)}
 }
 async function suspend(round){
  const prior=await worker(),at=Date.now();
  assert.ok(prior);
  await until(async()=>!(await worker()),'自然休眠',100000);
  const idleMs=Date.now()-at;
  await save({phase:'sleep',round,idleMs,...await processMemory()});
  const wake=Date.now(),id=await open(round,0);
  const next=await until(worker,'网页唤醒扩展');
  assert.notEqual(next.targetId,prior.targetId);
  await verifyPage(id);
  await save({phase:'wake',round,deliveryMs:Date.now()-wake,workerReplaced:true});
  return id;
 }
 await record('baseline',0,0);
 let round=0;
 do{
  round++;
  const id=await suspend(round);
  const sustained=round===4;
  const owner=(await worker()).targetId;
  for(let cycle=1;cycle<=(sustained?80:4);cycle++){
   const batch=await Promise.all(Array.from({length:9},(_,i)=>open(round,i+1)));
   await sleep(1200);await verifyPage(batch[8]);
   await record('load',round,10);
   await Promise.all(batch.map(close));await sleep(950);
   await record(sustained && cycle%10===0?'checkpoint':'drain',round,1);
   assert.equal((await worker()).targetId,owner,'活动期间后台意外重启');
   await sleep(4500);
  }
  await close(id);await sleep(1600);
  await record('released',round,0);
 }while(elapsed()*1000<duration||round<3);
 await close(control);
 const batches=log.filter(r=>r.phase==='load').length;
 check('自然休眠、导航唤醒、设置恢复与连接释放',{seconds:elapsed(),rounds:round,batches,pages:batches*9+round});
};
