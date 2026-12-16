'use strict';
const assert=require('node:assert/strict');
module.exports=({cdp,origin,other,until,sleep,check})=>{
 const zone='Intl.DateTimeFormat().resolvedOptions().timeZone';
 const evaluate=(page,code)=>cdp.evaluate(code,page.sid);
 const close=page=>cdp.call('Target.closeTarget',{targetId:page.targetId});
 const metrics=async page=>{
  const {metrics}=await cdp.call('Performance.getMetrics',{},page.sid);
  return Object.fromEntries(metrics.filter(m=>['JSHeapUsedSize','TaskDuration','ScriptDuration','Frames','Nodes'].includes(m.name)).map(m=>[m.name,m.value]));
 };
 async function measure(page){
  await cdp.call('Performance.enable',{},page.sid);
  await sleep(450);
  return {...await metrics(page),loadMs:await evaluate(page,'performance.getEntriesByType("navigation")[0]?.loadEventEnd')};
 }
 async function reference(baseline){
  const {targetId}=await cdp.call('Target.createTarget',{url:origin+'/bench'});
  const {sessionId:sid}=await cdp.call('Target.attachToTarget',{targetId,flatten:true});
  await until(()=>cdp.evaluate('document.title==="local test" && document.readyState==="complete"',sid),'对照页');
  assert.equal(await cdp.evaluate(zone,sid),baseline);
  check('未加载扩展',await measure({sid}));await close({targetId});
 }
 async function run({ev,newPage,loaded,version,baseline,request}){
  const managed=async()=>{
   const targets=(await request({op:'targets'})).tabs.filter(t=>t.url.startsWith(origin+'/bench?n='));
   const statuses=await Promise.all(targets.map(t=>request({op:'status',tabId:t.id,url:t.url})));
   return {pages:targets.length,attached:statuses.filter(r=>r.state.attached).length,connecting:statuses.filter(r=>r.state.status==='attaching').length};
  };
  const pageURL=origin+'/bench';
  await ev('chrome.storage.local.set({extensionEnabled:false,configRevision:2})');
  const off=await newPage(pageURL);
  check('总开关关闭',await measure(off));assert.equal(await evaluate(off,zone),baseline);await close(off);
  await ev('chrome.storage.local.set({extensionEnabled:true,configRevision:3})');
  const tabs=[];
  for(let i=1;i<=30;i++){
   const tab=await newPage(pageURL+'?n='+i);tabs.push(tab);
   if([1,10,30].includes(i)){
    await until(()=>evaluate(tab,zone+'.startsWith("Asia/Kat")'),'标签时区 '+i);
    check(i+' 个标签时的前台页样本',{...await measure(tab),...await until(async()=>{const current=await managed();return current.attached===i&&!current.connecting&&current},'已连接标签计数')});
   }
  }
  const focus=tabs.pop();
  for(const tab of tabs)await close(tab);
  await until(async()=>{const state=await managed();return state.pages===1&&state.attached===1&&!state.connecting},'关闭其他标签后连接回收');
  await evaluate(focus,'for(let i=0;i<12;i++){const f=document.createElement("iframe");f.src="/bench?frame="+i;document.body.append(f)};true');
  await sleep(1000);
  check('12 个同源内嵌页面',await metrics(focus));
  await evaluate(focus,'document.querySelectorAll("iframe").forEach(f=>f.remove());true');
  const before=await metrics(focus);await sleep(2000);const after=await metrics(focus);
  check('两秒空闲样本',{taskMs:(after.TaskDuration-before.TaskDuration)*1000,heapDelta:after.JSHeapUsedSize-before.JSHeapUsedSize});
  const updates=Array.from({length:50},(_,i)=>({configRevision:i+4,timezoneConfig:{enabled:true,mode:'manual',timezone:i%2?'Asia/Tokyo':'Europe/Paris',nativeEnhancement:false}}));
  await ev('(async()=>{for(const item of '+JSON.stringify(updates)+')await chrome.storage.local.set(item)})()');
  await until(()=>evaluate(focus,zone+'==="Asia/Tokyo"'),'50次写入后最终时区');
  await sleep(500);assert.equal(await evaluate(focus,zone),'Asia/Tokyo');
  check('50 次切换后',await metrics(focus));
  const samples=[];
  for(let i=0;i<3;i++){
   const panel=await newPage('chrome-extension://'+loaded.id+'/sidepanel.html');
   const sample=await measure(panel);
   sample.mapDocument=await evaluate(panel,'document.querySelector("#map-frame").getAttribute("src")');
   if(version!=='2.6.0')assert.equal(sample.mapDocument,null);
   samples.push(sample);
   if(i===2&&version!=='2.6.0'){
    await cdp.call('Network.enable',{},panel.sid);
    await cdp.call('Network.setBlockedURLs',{urls:['http://*','https://*']},panel.sid);
    await evaluate(panel,`(()=>{window.mapStarts=0;window.addEventListener('message',e=>{if(e.source===document.getElementById('map-frame').contentWindow&&e.data?.type==='mapReady')window.mapStarts++});document.querySelectorAll('nav button')[1].click();document.getElementById('fold-map').open=true;return true;})()`);
    await until(()=>evaluate(panel,'window.mapStarts===1'),'地图页面就绪');
    await evaluate(panel,"document.getElementById('fold-map').open=false");await sleep(250);
    await evaluate(panel,"document.getElementById('fold-map').open=true");await sleep(450);
    const starts=await evaluate(panel,'window.mapStarts');assert.equal(starts,1);check('离线展开地图、收起和再次展开，文档只初始化一次',starts);
   }
   await close(panel);
  }
  check('侧栏三次冷打开，不展开地图',samples);
  await close(focus);
  await until(async()=>!(await managed()).pages&&await ev('chrome.debugger.getTargets().then(ts=>!ts.some(t=>t.type==="page"&&t.attached&&t.url.includes("timezone-compat.test")))'),'关闭全部测试页面后清理');
  check('关闭全部后连接已释放',true);
 }
 return {reference,run};
};
