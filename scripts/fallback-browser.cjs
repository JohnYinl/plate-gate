'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path');
module.exports=async function({profile,cdp,origin,ev,newPage,request,until,check}){
 const folder=await fs.mkdtemp(path.join(profile,'local-frame-'));
 await fs.writeFile(path.join(folder,'manifest.json'),JSON.stringify({
  name:'Local panel fixture',manifest_version:3,version:'1',
  content_scripts:[{matches:['http://timezone-compat.test/bench*'],run_at:'document_end',js:['panel.js']}],
  web_accessible_resources:[{resources:['frame.html'],matches:['http://timezone-compat.test/*']}]
 }));
 await fs.writeFile(path.join(folder,'frame.html'),'<body>Local search panel</body>');
 await fs.writeFile(path.join(folder,'panel.js'),`
 const add=()=>{const f=document.createElement('iframe');f.id='local-peer';f.src=chrome.runtime.getURL('frame.html');document.body.append(f)};
 document.addEventListener('add-local-panel',add);
 if(location.search==='?early')add();
 `);
 await cdp.call('Extensions.loadUnpacked',{path:folder});
 // Do not mix unrelated native-locale failures on previously opened test sites into the fallback-only commit.
 await ev("chrome.tabs.query({}).then(t=>t.filter(x=>/^http:/.test(x.url)).map(x=>x.id)).then(ids=>ids.length?chrome.tabs.remove(ids):null)");
 async function set(zone,language,lat,lng,precision){
  const {config,revision}=await request({op:'snapshot'});
  config.siteScopeConfig={mode:'all',domains:[],excludedDomains:[]};
  config.excludedDomains=[];
  config.manualLocationConfig={enabled:true,latitude:lat,longitude:lng};
  if(precision)config.manualLocationConfig.precision=precision;
  config.timezoneConfig={enabled:!!zone,mode:'manual',timezone:zone||'Asia/Tokyo',nativeEnhancement:false};
  config.languageConfig={enabled:true,language,languages:[language,language.slice(0,2)],acceptLanguage:language+','+language.slice(0,2)+';q=0.9'};
  await request({op:'commit',config,revision,applyOpenTabs:false});
 }
 await set('Asia/Tokyo','ja-JP',35,139);
 await cdp.call('Browser.grantPermissions',{origin,permissions:['geolocation']});
 for(const phase of ['early','late']){
  const url=origin+'/bench?'+phase;
  // Don't keep an inspector attached during navigation or reconnection.
  const page=await cdp.call('Target.createTarget',{url});
  const run=async s=>{
   const {sessionId}=await cdp.call('Target.attachToTarget',{targetId:page.targetId,flatten:true});
   try{return await cdp.evaluate(s,sessionId)}
   finally{await cdp.call('Target.detachFromTarget',{sessionId})}
  };
  const id=await until(()=>ev('chrome.tabs.query({}).then(t=>t.find(x=>x.url==='+JSON.stringify(url)+')?.id)'),'识别测试标签');
  const state=async()=> (await request({op:'status',tabId:id,url})).state;
  const connected=async()=> (await state()).mode==='cdp' && await ev('chrome.debugger.getTargets().then(t=>t.some(x=>x.tabId==='+id+'&&x.attached))');
  await until(()=>ev('chrome.tabs.get('+id+').then(t=>t.status==="complete")'),'页面提交');
  const stamp=await run('performance.timeOrigin');
  const measure=async (script,zone,language,lat,lng)=>{
   if(script){
    const probe=await ev('chrome.debugger.sendCommand({tabId:'+id+'},"Runtime.evaluate",{expression:"void 0"}).then(()=>"connected",e=>e.message)');
    assert.match(probe,/not attached|cannot access|not allowed/i,'回退期间原生连接仍可执行指令 '+probe);
    const stateNow=await state();
    assert.equal(stateNow.mode,'fallback');
   }
   const value=await run(`(async()=>{
    const geo=await new Promise(resolve=>{
     navigator.geolocation.getCurrentPosition(p=>resolve([p.coords.latitude,p.coords.longitude,p.coords.accuracy]),e=>resolve(e.code),{timeout:3000});
     setTimeout(()=>resolve(null),4000);
    });
    return {geo,zone:Intl.DateTimeFormat().resolvedOptions().timeZone,language:navigator.language,
     languages:[...navigator.languages],header:await fetch('/header',{cache:'no-store'}).then(r=>r.text()),
     own:['language','languages','geolocation'].map(k=>Object.hasOwn(navigator,k)),stamp:performance.timeOrigin};
   })()`);
   assert.equal(value.stamp,stamp,'不得静默刷新');
   assert.deepEqual(value.own,[script,script,script]);
   assert.ok(Array.isArray(value.geo)&&Math.abs(value.geo[0]-lat)<.01&&Math.abs(value.geo[1]-lng)<.01,JSON.stringify(value));
   if(zone)assert.equal(value.zone,zone);
   assert.equal(value.language,language);
   assert.deepEqual(value.languages,[language,language.slice(0,2)]);
   assert.ok(value.header.startsWith(language),value.header);
   return value;
  };
  const range={position:'approximate',radius:250,cadence:'session',accuracy:'range',min:17,max:28};
  let before;
  if(phase==='late'){
   await until(connected,'先建立正常连接');
   await until(()=>run("navigator.language==='ja-JP' && Intl.DateTimeFormat().resolvedOptions().timeZone==='Asia/Tokyo'"),'原生设置送达');
   before=await measure(false,'Asia/Tokyo','ja-JP',35,139);
   const [lat,lon,accuracy]=before.geo;
   const distance=Math.hypot((lat-35)*111195,(lon-139)*91086);
   assert.ok(accuracy>=17 && accuracy<=28 && distance>0 && distance<=250.1,JSON.stringify(before));
   check('冲突前原生定位、时区和语言',before);
   await run("document.dispatchEvent(new Event('add-local-panel'))");
  }
  await until(async()=>{const s=await state();return s.status==='restricted'&&s.mode==='fallback'&&s.fallbackApplied?.language&&s.fallbackApplied.location},'进入脚本回退',7000).catch(async e=>{const s=await state();throw Error(e.message+' '+JSON.stringify([s.status,s.mode,s.message,s.fallbackApplied]))});
  await until(()=>run("Intl.DateTimeFormat().resolvedOptions().timeZone==='Asia/Tokyo'"),'回退时区送达');
  const during=await measure(true,'Asia/Tokyo','ja-JP',35,139);
  if(before)assert.deepEqual(during.geo,before.geo);
  else assert.equal(during.geo[2],50);
  check('扩展面板回退 '+phase,during);
  if(phase==='early'){
   // Select a test installation whose real hour boundary falls in the next
   // few seconds. Browser time, alarms and production code are unchanged.
   const {precisionClock}=await import('../src/background/precision.js');
   const cadence={...range,cadence:'hour'};
   const now=Date.now();let key,deadline;
   for(let n=0;n<50000;n++){
    key=require('node:crypto').randomUUID();
    deadline=precisionClock(cadence,key,null,now).next;
    if(deadline-now>7000 && deadline-now<9500)break;
   }
   assert.ok(deadline-now>7000 && deadline-now<9500);
   await ev("chrome.storage.local.set({precisionInstallKey:"+JSON.stringify(key)+"})");
   await set('Asia/Tokyo','ja-JP',35,139,cadence);
   const peer=await cdp.call('Target.createTarget',{url:origin+'/bench?companion',background:false});
   const nativePoint=async()=>{
    const {sessionId}=await cdp.call('Target.attachToTarget',{targetId:peer.targetId,flatten:true});
    try{await cdp.call('Page.bringToFront',{},sessionId);return await cdp.evaluate(`new Promise((resolve,reject)=>{
     if(Object.hasOwn(navigator,'geolocation'))return reject(Error('Expected native geolocation'));
     navigator.geolocation.getCurrentPosition(p=>resolve([p.coords.latitude,p.coords.longitude,p.coords.accuracy,performance.timeOrigin]),()=>resolve([]),{maximumAge:0,timeout:1500});
    })`,sessionId)}finally{await cdp.call('Target.detachFromTarget',{sessionId})}
   };
   const scheduled=await ev("chrome.alarms.get('precisionBoundary')");
   assert.ok(Math.abs(scheduled.scheduledTime-deadline)<50);
   const startPoint=await measure(true,'Asia/Tokyo','ja-JP',35,139);
   const match=async point=>{
    const a=await nativePoint();
    return a.length===4&&a.slice(0,3).every((v,i)=>v===point.geo[i])&&a;
   };
   const nativeBefore=await until(()=>match(startPoint),'周期前双页实值一致',6000);
   assert.ok(Date.now()<deadline);
   await new Promise(r=>setTimeout(r,Math.max(0,deadline-Date.now()+600)));
   const endPoint=await until(async()=>{
    const v=await measure(true,'Asia/Tokyo','ja-JP',35,139);
    return v.geo[0]!==startPoint.geo[0] && v;
   },'按小时更新回退坐标',35000);
   assert.equal(startPoint.geo[2],endPoint.geo[2]);
   assert.ok(startPoint.geo[2]>=17&&startPoint.geo[2]<=28);
   const next=await ev("chrome.alarms.get('precisionBoundary')");
   assert.ok(Math.abs(next.scheduledTime-deadline-3600000)<50);
   const nativeAfter=await until(()=>match(endPoint),'周期后双页实值一致',6000);
   assert.equal(nativeAfter[3],nativeBefore[3]);
   check('正常与回退页面跨周期一致',{nativeBefore,nativeAfter});
   await cdp.call('Target.closeTarget',{targetId:peer.targetId});
   check('浏览器定时换点与下一周期',{before:startPoint.geo,after:endPoint.geo,period:next.scheduledTime-scheduled.scheduledTime});
   await set(null,'fr-FR',48,2,{...range,position:'exact',accuracy:'fixed',min:23,max:23,cadence:'never'});
   await until(()=>run("navigator.language==='fr-FR'"),'回退配置更新');
   const exact=await measure(true,null,'fr-FR',48,2);
   assert.deepEqual(exact.geo,[48,2,23]);
   check('关闭时区后独立更新定位和语言',exact);
   await set(null,'fr-FR',48,2,{...range,position:'exact',accuracy:'auto',cadence:'never'});
   const auto=await measure(true,null,'fr-FR',48,2);
   assert.ok(auto.geo[2]>=35 && auto.geo[2]<=100);
   check('自动精度与原坐标',auto);
   await set('Asia/Tokyo','ja-JP',35,139);
   await until(()=>run("navigator.language==='ja-JP' && Intl.DateTimeFormat().resolvedOptions().timeZone==='Asia/Tokyo'"),'恢复目标配置');
  }
  const start=Date.now();
  await run("document.querySelector('#local-peer').remove()");
  await until(connected,'原标签自动恢复连接',10000);
  await until(()=>run("!Object.hasOwn(navigator,'geolocation')&&navigator.language==='ja-JP'"),'撤销主页面覆盖');
  const ms=Date.now()-start;
  const restored=await measure(false,'Asia/Tokyo','ja-JP',35,139);
  assert.deepEqual(restored.geo,during.geo);
  check('移除面板自动恢复 '+phase,{ms,...restored});
  await cdp.call('Target.closeTarget',{targetId:page.targetId});
  if(phase==='early')await set('Asia/Tokyo','ja-JP',35,139,range);
 }
};
