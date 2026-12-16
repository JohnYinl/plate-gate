'use strict';
// 真实扩展仅加载到独立 headless 配置；调试控制器用于观察和生成原生日期参照。
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http');
const {spawn}=require('node:child_process'),{createHash}=require('node:crypto');
const assert=require('node:assert/strict');
const {CDP,until,sleep}=require('./cdp-client.cjs');
const sameZone=(actual,expected)=>assert.equal(new Intl.DateTimeFormat('en',{timeZone:actual}).resolvedOptions().timeZone,new Intl.DateTimeFormat('en',{timeZone:expected}).resolvedOptions().timeZone);
const screenshotOnly=process.argv.includes('--screenshots');
const root=path.resolve(__dirname,'..'),version=JSON.parse(require('node:fs').readFileSync(path.join(root,'src/manifest.json'))).version;
const beforePrivacy=version==='2.5.2';
const soak=process.env.RG_SOAK==='1';
const bench=process.env.RG_PERF==='1';
const reportDir=path.join(root,'reports',(process.env.PG_FRAME_TEST==='1'?'frame-':soak?'soak-'+process.argv[2]+'-':bench?'performance-':beforePrivacy?'privacy-before-':process.env.REGIONGLIDE_BASELINE==='1'?'baseline-159-':'compatibility-')+version);let scratch;
async function hashes(){const out={};for(const p of (await fs.readdir(path.join(root,'src'),{recursive:true})).sort()){const full=path.join(root,'src',p);if((await fs.stat(full)).isFile())out[p.split(path.sep).join('/')]=createHash('sha256').update(await fs.readFile(full)).digest('hex');}return out;}
const workerSource=`function snapshot(){return {zone:Intl.DateTimeFormat().resolvedOptions().timeZone,offset:new Date('2026-01-15T12:34:56Z').getTimezoneOffset(),temporal:globalThis.Temporal?.Now?.timeZoneId?.()||null};}self.onmessage=e=>{if(e.data==='nested'){const child=new Worker(URL.createObjectURL(new Blob(['self.onmessage=()=>postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)'],{type:'application/javascript'})));child.onmessage=x=>{postMessage({nested:x.data});child.terminate();};child.postMessage('go');}else postMessage(snapshot());};`;
const sharedSource=`let count=0;const id=Math.random();onconnect=e=>{const p=e.ports[0];count++;p.onmessage=()=>p.postMessage({zone:Intl.DateTimeFormat().resolvedOptions().timeZone,count,id});p.start();};`;
function pageHtml(){return `<!doctype html><meta charset="utf-8"><title>时区隔离验收</title><script>
// This probe runs as ordinary page JavaScript, without extension permissions.
const replies=[];
window.addEventListener('__ipgeo_timezone_ack_v1',e=>{try{replies.push(JSON.parse(e.detail))}catch{}});
window.inspectPrivacy=()=>{
 const old=globalThis.__ipgeoTimezoneRuntime?.snapshot?.();
 const n=replies.length;
 window.dispatchEvent(new Event('__ipgeo_timezone_query_v1'));
 return {zone:Intl.DateTimeFormat().resolvedOptions().timeZone,hasSnapshot:!!old,raw:old?.nativeTimezone,
   queryAnswered:replies.length>n,keys:[...new Set(replies.flatMap(r=>Object.keys(r)))].sort(),
   rawEvents:replies.filter(r=>'nativeTimezone' in r).map(r=>r.nativeTimezone),count:replies.length};
};
window.firstRead={zone:Intl.DateTimeFormat().resolvedOptions().timeZone,offset:new Date().getTimezoneOffset(),at:performance.now()};
window.earlyWorkerPromise=new Promise(resolve=>{const w=new Worker(URL.createObjectURL(new Blob(['onmessage=()=>postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)'],{type:'application/javascript'})));w.onmessage=e=>{w.terminate();resolve(e.data);};w.postMessage('go');setTimeout(()=>{w.terminate();resolve('timeout');},7000);});
window.errors=[];addEventListener('error',e=>errors.push(e.message));
window.sample=(epoch)=>{const d=new Date(epoch);return {epoch:d.getTime(),offset:d.getTimezoneOffset(),parts:[d.getFullYear(),d.getMonth(),d.getDate(),d.getDay(),d.getHours(),d.getMinutes(),d.getSeconds(),d.getMilliseconds()],str:d.toString(),date:d.toDateString(),time:d.toTimeString(),iso:d.toISOString(),locale:d.toLocaleString('en-US'),explicit:d.toLocaleString('en-US',{timeZone:'UTC'}),intl:Intl.DateTimeFormat('en-US').resolvedOptions().timeZone,explicitIntl:new Intl.DateTimeFormat('en-US',{timeZone:'UTC'}).resolvedOptions().timeZone,temporal:globalThis.Temporal?.Now?.timeZoneId?.()||null};};
window.constructions=()=>({multi:new Date(2026,0,15,12,34,56,789).getTime(),boundary:[[2026,2,8,2,30],[2026,10,1,1,30],[2026,9,4,2,15],[2026,3,5,1,45],[2026,0,null],[2026,0,undefined]].map(a=>new Date(...a).getTime()),local:Date.parse('2026-01-15T12:34:56'),utc:Date.parse('2026-01-15T12:34:56Z'),dateOnly:Date.parse('2026-01-15'),call:typeof Date(),invalid:Number.isNaN(new Date('x').getTime()),sub:new (class X extends Date{})(0) instanceof Date,setters:(()=>{const d=new Date('2026-01-15T12:34:56.789Z');return [d.setHours(3,2,1,0),d.setMonth(5),d.setDate(20),d.setFullYear(2020)];})()});
window.runWorker=(kind,nested=false)=>new Promise(resolve=>{let url,opts={};const src=${JSON.stringify(workerSource)};if(kind==='url')url='/worker.js';else if(kind==='module'){url='/module-worker.js';opts.type='module';}else if(kind==='blob-module'){url=URL.createObjectURL(new Blob([src],{type:'application/javascript'}));opts.type='module';}else if(kind==='data')url='data:application/javascript,'+encodeURIComponent(src);else url=URL.createObjectURL(new Blob([src],{type:'application/javascript'}));let w;const timer=setTimeout(()=>{w?.terminate();resolve({timeout:true});},7000);try{w=new Worker(url,opts);w.onmessage=e=>{clearTimeout(timer);w.terminate();resolve(e.data);};w.onerror=e=>{clearTimeout(timer);resolve({error:e.message||'启动失败'});};w.postMessage(nested?'nested':'go');}catch(e){clearTimeout(timer);resolve({error:e.message});}});
window.sharedUrl=URL.createObjectURL(new Blob([${JSON.stringify(sharedSource)}],{type:'application/javascript'}));
window.openShared=()=>new Promise(resolve=>{const w=new SharedWorker(sharedUrl,{name:'timezone-shared'});w.port.start();w.port.onmessage=e=>resolve(e.data);w.port.postMessage('go');setTimeout(()=>resolve({timeout:true}),7000);});
</script><body><p>仅用于独立配置验收</p></body>`;}
async function main(){
 await fs.mkdir(reportDir,{recursive:true});scratch=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'plate-gate-'+version+'-'));
 const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/child'){res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});return res.end('<script>setTimeout(()=>parent.postMessage({header:'+JSON.stringify(req.headers['accept-language'])+',language:navigator.language,zone:Intl.DateTimeFormat().resolvedOptions().timeZone},"*"),500)</script>');}
  if(url.pathname==='/header'){res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store','Access-Control-Allow-Origin':'*'});return res.end(req.headers['accept-language']||'');}
  if(url.pathname==='/bench'){res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});return res.end('<!doctype html><title>local test</title><body>region</body>');}
  if(['/worker.js','/module-worker.js'].includes(url.pathname)){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end(workerSource);}
  if(url.pathname==='/sw.js'){res.writeHead(200,{'Content-Type':'application/javascript','Service-Worker-Allowed':'/'});return res.end(`self.addEventListener('message',e=>e.ports[0]?.postMessage({zone:Intl.DateTimeFormat().resolvedOptions().timeZone}));self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(clients.claim()));`);}
  let headers={'Content-Type':'text/html;charset=utf-8'};if(url.pathname==='/strict')headers['Content-Security-Policy']="default-src 'self'; script-src 'self' 'unsafe-inline'; worker-src 'self' data:";
  if(url.pathname==='/trusted')headers['Content-Security-Policy']="require-trusted-types-for 'script'";
  if(url.pathname==='/isolated'){headers['Cross-Origin-Opener-Policy']='same-origin';headers['Cross-Origin-Embedder-Policy']='require-corp';}
  res.writeHead(200,headers);res.end(pageHtml());});
 // Reuse sockets across 4.5 s pauses and 30 s idle cycles.
 if(soak)server.keepAliveTimeout=120000;
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
 const origin='http://timezone-compat.test:'+port,other='http://frame-compat.test:'+port,oracleOrigin='http://oracle-compat.test:'+port;
 const report={版本:version,时间:new Date().toISOString(),源文件SHA256:await hashes(),测试类型:'真实扩展、独立浏览器配置；未读取日常配置',已接受边界:['Chrome首次读取窗口','URL/module Worker、SharedWorker、ServiceWorker不承诺覆盖','既有Worker不追溯更新'],结果:[]};
 const browsers={chrome:'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',edge:'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'};
 try{for(const name of process.argv.slice(2).filter(x=>x!=='--screenshots').length?process.argv.slice(2).filter(x=>x!=='--screenshots'):['chrome','edge']){
  const profile=await fs.mkdtemp(path.join(scratch,name+'-'));const entry={浏览器:name,测试配置路径长度:profile.length,检查:[],断言通过:false,临时配置已清理:false};report.结果.push(entry);let cdp,child,closed=false,backgroundSession;
  const check=(label,data)=>{entry.检查.push({项目:label,结果:data});console.log(name+'：'+label);};
  try{
   child=spawn(browsers[name],['--headless=new','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'--enable-unsafe-extension-debugging','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--no-proxy-server','--unsafely-treat-insecure-origin-as-secure='+[origin,other,oracleOrigin].join(','),'--host-resolver-rules=MAP timezone-compat.test 127.0.0.1, MAP frame-compat.test 127.0.0.1, MAP oracle-compat.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','about:blank'],{windowsHide:true,stdio:'ignore'});
   const active=await until(async()=>{try{return (await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).trim().split('\n');}catch{}},'测试浏览器启动');
   cdp=await CDP.connect('ws://127.0.0.1:'+active[0]+active[1]);entry.版本=await cdp.call('Browser.getVersion');
   const blank=(await cdp.call('Target.getTargets')).targetInfos.find(t=>t.type==='page'&&t.url==='about:blank');
   const baseSession=await cdp.call('Target.attachToTarget',{targetId:blank.targetId,flatten:true});
   const baseline=await cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone',baseSession.sessionId);
   await cdp.call('Target.detachFromTarget',{sessionId:baseSession.sessionId});
   const perf=bench?require('./performance.cjs')({cdp,origin,other,until,sleep,check}):null;
   if(bench)await perf.reference(baseline);
   const earlierPeer=!soak&&!bench&&!beforePrivacy&&!screenshotOnly&&version==='2.12.0' ? await require('./webrtc-browser.cjs').prepareEarlierPeer(profile,cdp) : null;
   const loaded=await cdp.call('Extensions.loadUnpacked',{path:path.join(root,'src')});
   const bg=await until(async()=>{const {targetInfos}=await cdp.call('Target.getTargets');return targetInfos.find(t=>t.type==='service_worker'&&t.url==='chrome-extension://'+loaded.id+'/background.js');},'扩展后台启动');
   const bgSession=backgroundSession=(await cdp.call('Target.attachToTarget',{targetId:bg.targetId,flatten:true})).sessionId;
   const ev=s=>cdp.evaluate(s,bgSession);

   await until(()=>ev('typeof chrome!=="undefined" && !!chrome.runtime?.id'),'等待扩展后台注册完成');
   const brand=await ev('({name:chrome.runtime.getManifest().name,version:chrome.runtime.getManifest().version})');assert.match(brand.name,/^PlateGate · /);assert.equal(brand.version,version);check('扩展品牌与版本',brand);
   if(soak){await require('./soak.cjs')({cdp,loaded,origin,other,entry,reportDir,bgSession,check});entry.断言通过=true;continue;}
   // Drive the unmodified extension through an extension-origin tab and the v2 interface.
   const control=await newPage('chrome-extension://'+loaded.id+'/README.md');
   const rpc=async data=>cdp.evaluate('chrome.runtime.sendMessage('+JSON.stringify({action:'v2',...data})+')',control.sid);
   const request=async data=>{const r=await rpc(data);assert.equal(r?.status,'ok',r?.message);return r;};
   await until(async()=> (await request({op:'snapshot'})).config,'扩展管理接口可用');
   if(earlierPeer)await earlierPeer(request,check);
   check('扩展管理接口可用',{module:await ev('chrome.runtime.getManifest().background.type')});
   await ev(`chrome.storage.local.set({manualLocationConfig:{enabled:true,latitude:35,longitude:139},timezoneConfig:{enabled:true,mode:'manual',timezone:'Asia/Kathmandu',nativeEnhancement:false},languageConfig:{enabled:false,language:'en-US',languages:['en-US'],acceptLanguage:'en-US'},excludedDomains:['oracle-compat.test'],siteScopeConfig:{mode:'all',domains:[],excludedDomains:['oracle-compat.test']},configRevision:1})`);
   async function newPage(url){const {targetId}=await cdp.call('Target.createTarget',{url:'about:blank'});const sid=(await cdp.call('Target.attachToTarget',{targetId,flatten:true})).sessionId;await cdp.call('Page.bringToFront',{},sid);await cdp.call('Page.navigate',{url},sid);await until(()=>cdp.evaluate('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"',sid),'页面加载');return {targetId,sid};}
   if(process.env.PG_FRAME_TEST==='1'){await require('./fallback-browser.cjs')({profile,cdp,origin,ev,newPage,request,until,check});entry.断言通过=true;continue;}
   if(bench){await perf.run({ev,newPage,loaded,version,baseline,request});entry.断言通过=true;continue;}
   const page=await newPage(origin+'/page'),run=s=>cdp.evaluate(s,page.sid);
   const tab=await until(()=>ev(`chrome.tabs.query({}).then(t=>t.find(x=>x.url===${JSON.stringify(origin+'/page')}))`),'测试标签识别');
   async function capturePanel(){
   const panel=await newPage('chrome-extension://'+loaded.id+'/sidepanel.html?tabId='+tab.id+'&url='+encodeURIComponent(origin+'/page'));await ev('chrome.tabs.update('+tab.id+',{active:true})');await until(()=>cdp.evaluate('document.getElementById("environment-state").textContent.includes("网页时区已设置")',panel.sid),'真实侧栏绑定目标');// Wait for activation-triggered attachment notifications to finish before
   // measuring. A later notification must still invalidate stale results.
   let lastEpoch=-1,quietSince=Date.now();
   await until(async()=>{
    const epoch=await cdp.evaluate("import('./ui/panel-state.js').then(m=>m.panelState.observationEpoch)",panel.sid);
    const busy=(await statusFor(tab)).status==='attaching';
    if(busy||epoch!==lastEpoch){lastEpoch=epoch;quietSince=Date.now();}
    return !busy&&Date.now()-quietSince>600;
   },'侧栏目标与连接稳定');
   await cdp.evaluate('document.getElementById("self-check").click()',panel.sid);try{await until(()=>cdp.evaluate('document.getElementById("actual-timezone").className==="state-success"',panel.sid),'侧栏显式时区实测');}catch(error){entry.侧栏失败状态=await cdp.evaluate('({状态:document.getElementById("environment-state").textContent,实测:document.getElementById("actual-timezone").textContent,详情:document.getElementById("check-result").textContent})',panel.sid);throw error;}const panelState=await cdp.evaluate('({标题:document.title,品牌:document.querySelector("header small").textContent,名称:document.querySelector("header h1").textContent,模式:document.getElementById("environment-state").textContent,说明:document.getElementById("effect-reason").textContent,时区实测:document.getElementById("actual-timezone").textContent})',panel.sid);assert.equal(panelState.标题,'PlateGate · 地域切换 '+version);assert.equal(panelState.品牌,'PLATEGATE · '+version);assert.equal(panelState.名称,'地域切换');assert.match(panelState.说明,/首次|Worker/);assert.doesNotMatch(panelState.模式,/异常/);assert.doesNotMatch(panelState.说明,/Internal error/);check('真实侧栏绑定目标并显式实测',panelState);if(version==='2.12.0')await until(()=>cdp.evaluate("document.getElementById('health-policy').textContent.includes('WebRTC')",panel.sid),'WebRTC 策略回读');entry.截图说明='侧栏作为独立扩展页加载，目标网页保持活动。';await cdp.call('Emulation.setDeviceMetricsOverride',{width:380,height:830,deviceScaleFactor:1,mobile:false},panel.sid);
   assert.equal(await cdp.evaluate("document.getElementById('site-name').textContent",panel.sid),'timezone-compat.test');
   const layout=await cdp.evaluate('({width:innerWidth,content:document.documentElement.scrollWidth})',panel.sid);
   assert.ok(layout.content<=layout.width,'侧栏出现横向滚动');check('380px 侧栏宽度',layout);
   const navChecks=await cdp.evaluate(`(()=>{
    const results=[];
    for(const i of [1,2,3,0]){
      document.querySelectorAll('nav button')[i].click();
      const panel=document.getElementById('view-'+i);
      results.push(!panel.hidden&&document.querySelectorAll('.view:not([hidden])').length===1&&document.documentElement.scrollWidth<=innerWidth);
    }
    return results;
   })()`,panel.sid);
   assert.deepEqual(navChecks,[true,true,true,true]);check('四个分区切换，单页显示且无横向溢出',navChecks);
   await cdp.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:name==='chrome'?'light':'dark'}]},panel.sid);
   await sleep(300);
   await cdp.call('Page.bringToFront',{},panel.sid);
   await until(()=>cdp.evaluate('document.visibilityState==="visible" && document.querySelector(".brand img").naturalWidth===128',panel.sid),'侧栏图标已加载并可见');
   const shot=await cdp.call('Page.captureScreenshot',{format:'png'},panel.sid);await fs.writeFile(path.join(reportDir,name+'-panel.png'),Buffer.from(shot.data,'base64'));
   await cdp.call('Page.bringToFront',{},page.sid);
   if(version==='2.12.0'&&!screenshotOnly)await require('./region-browser.cjs')({panel,cdp,newPage,origin,other,until,ev,check,rpc,request,statusFor});
   }
   const statusFor=async t=>(await request({op:'status',tabId:t.id,url:t.url})).state;
   const read=async()=>(await statusFor(tab)).timezoneRuntime;
   const tree=await cdp.call('Page.getFrameTree',{},page.sid);
   const isolatedReference=await cdp.call('Page.createIsolatedWorld',{frameId:tree.frameTree.frame.id,worldName:'PlateGate test reference'},page.sid);
   async function referenceZone(){
    const result=await cdp.call('Runtime.evaluate',{contextId:isolatedReference.executionContextId,expression:'Intl.DateTimeFormat().resolvedOptions().timeZone',returnByValue:true},page.sid);
    return result.result.value;
   }const rules=await ev('Promise.all([chrome.declarativeNetRequest.getDynamicRules(),chrome.declarativeNetRequest.getSessionRules()])');assert.deepEqual(rules,[[],[]]);check('DNR原生规则读写与关闭语言清理',rules);
   await until(async()=>{const s=await read();return s?.mode==='js'&&s.timezone==='Asia/Kathmandu'&&s;},'JS时区配置送达');
   check('首次读取及配置送达窗口',{首次:await run('firstRead'),配置后:await read()});
   assert.notEqual(baseline,'Asia/Kathmandu');
   const privacy=await until(async()=>{const r=await run('inspectPrivacy()');return r.count&&r;},'收到页面事件');
   sameZone(privacy.zone,'Asia/Kathmandu');
   check('普通网页诊断隐私对照',{原生参照:baseline,...privacy});
   if(beforePrivacy){
     assert.equal(privacy.raw,baseline);assert.ok(privacy.rawEvents.includes(baseline));
     assert.equal(privacy.queryAnswered,true);entry.断言通过=true;continue;
   }
   assert.equal(privacy.hasSnapshot,false);assert.equal(privacy.queryAnswered,false);
   assert.deepEqual(privacy.rawEvents,[]);assert.deepEqual(privacy.keys,['mode','sequence']);
   const basic=await run(`({zone:Intl.DateTimeFormat().resolvedOptions().timeZone,offset:new Date('2026-01-15T12:00:00Z').getTimezoneOffset(),languages:[navigator.language,...navigator.languages],errors})`);
   sameZone(basic.zone,'Asia/Kathmandu');assert.equal(basic.offset,-345);assert.deepEqual(basic.errors,[]);check('默认JS时区、语言保持原生',basic);const early=await run('earlyWorkerPromise');sameZone(early,'Asia/Kathmandu');check('配置送达前内联Worker等待后覆盖',{zone:early});
   if(screenshotOnly){await capturePanel();entry.断言通过=true;continue;}
   // Finish initial navigation before opening the comparison tab. Keep the
   // test tab visible during configuration, and check reactivation separately.
   await until(async()=>{const s=await statusFor(tab);return s.attached&&s.status!=='attaching'},'初次连接完成');
   const oracle=await newPage(oracleOrigin+'/oracle');
   await cdp.call('Page.bringToFront',{},page.sid);
   await until(()=>run('document.visibilityState==="visible"'),'切回被测网页');
   check('切换对照标签后原页面重新可见',true);
   const epochs=[Date.UTC(2026,0,15,12,34,56,789),Date.UTC(2026,6,15,12,34,56,789),Date.UTC(2026,2,8,6,59,59),Date.UTC(2026,2,8,7,0,0),Date.UTC(2026,10,1,5,30),Date.UTC(2026,10,1,6,30),Date.UTC(1800,0,1,12,34,56)];
   let revision=1;
   async function setZone(zone,native=false){
    const saved=await request({op:'snapshot'});
    saved.config.timezoneConfig={enabled:true,mode:'manual',timezone:zone,nativeEnhancement:native};
    const result=await request({op:'commit',revision:saved.revision,config:saved.config,applyOpenTabs:false});
    revision=result.revision;
    await until(async()=>{const s=await read();return s?.revision===revision&&s.timezone===zone&&s.mode!=='waiting';},'新时区应用');return read();
   }
   if(!beforePrivacy&&version!=='2.5.3'){
    const burst=['Asia/Tokyo','Europe/Paris','UTC','America/New_York','Asia/Kathmandu'];
    const updates=burst.map(timezone=>({timezoneConfig:{enabled:true,mode:'manual',timezone,nativeEnhancement:false},configRevision:++revision}));
    await ev('(async()=>{for(const update of '+JSON.stringify(updates)+')await chrome.storage.local.set(update)})()');
    await until(async()=>{const r=await read();return r.revision===revision&&r.timezone===burst.at(-1)&&r.mode==='js';},'快速切换后配置送达');
    await sleep(400);
    const last=await read();
    assert.equal(last.revision,revision);
    sameZone(await run('Intl.DateTimeFormat().resolvedOptions().timeZone'),burst.at(-1));
    check('连续五次更新后页面与最后保存的版本一致',{revision,timezone:last.timezone});
   }
   for(const zone of ['Asia/Kathmandu','America/New_York','Australia/Lord_Howe','Europe/Paris','UTC']){
    await setZone(zone);await cdp.call('Emulation.setTimezoneOverride',{timezoneId:zone},oracle.sid);
    for(const epoch of epochs){const actual=await run('sample('+epoch+')'),expected=await cdp.evaluate('sample('+epoch+')',oracle.sid);if(actual.temporal&&expected.temporal){sameZone(actual.temporal,expected.temporal);actual.temporal=expected.temporal;}assert.deepEqual(actual,expected,'日期语义不一致 '+zone+' '+epoch);}
    assert.deepEqual(await run('constructions()'),await cdp.evaluate('constructions()',oracle.sid),'构造或setter不一致 '+zone);
    assert.equal(await referenceZone(),baseline,'原生参照污染了被测页面');check('原生参照比对：'+zone,{日期样本:epochs.length,构造解析和写入:true});
   }
   await cdp.call('Emulation.setTimezoneOverride',{timezoneId:''},oracle.sid);await setZone('Asia/Kathmandu');
   const workers={};for(const kind of ['blob','data','url','module','blob-module'])workers[kind]=await run('runWorker('+JSON.stringify(kind)+')');
   sameZone(workers.blob.zone,'Asia/Kathmandu');sameZone(workers.data.zone,'Asia/Kathmandu');for(const kind of ['url','module','blob-module'])assert.equal(workers[kind].zone,baseline);workers.nested=await run(`runWorker('blob',true)`);sameZone(workers.nested.nested,'Asia/Kathmandu');check('Worker覆盖和真实泄漏边界',workers);
   const shared1=await run('openShared()'),shared2=await run('openShared()');assert.equal(shared1.id,shared2.id);assert.equal(shared2.count,shared1.count+1);assert.equal(shared2.zone,baseline);const second=await newPage(origin+'/second');const sharedUrl=await run('sharedUrl');const shared3=await cdp.evaluate('new Promise(resolve=>{const w=new SharedWorker('+JSON.stringify(sharedUrl)+',{name:"timezone-shared"});w.port.start();w.port.onmessage=e=>resolve(e.data);w.port.postMessage("go");})',second.sid);assert.equal(shared3.id,shared1.id);assert.equal(shared3.count,3);check('SharedWorker未覆盖且跨标签共享身份保持',{shared1,shared2,shared3});
   const sw=await run(`(async()=>{const r=await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;return new Promise(resolve=>{const m=new MessageChannel();m.port1.onmessage=e=>resolve(e.data);r.active.postMessage('read',[m.port2]);setTimeout(()=>resolve({timeout:true}),7000);});})()`);assert.equal(sw.zone,baseline);check('ServiceWorker未覆盖',sw);
   const frames=await run(`(async()=>{const urls=['about:blank',${JSON.stringify(origin+'/frame')},${JSON.stringify(other+'/frame')}];for(const url of urls){const f=document.createElement('iframe');f.src=url;document.body.append(f);await new Promise(resolve=>{f.onload=resolve;setTimeout(resolve,1000);});}return document.querySelectorAll('iframe').length;})()`);
   assert.equal(frames,3);await sleep(400);
   const probe=await run(`(async()=>{
    const w=document.querySelectorAll('iframe')[1].contentWindow;
    const worker=new w.Worker('data:text/javascript,'+encodeURIComponent('postMessage(Intl.DateTimeFormat().resolvedOptions().timeZone)'));
    const workerZone=await new Promise(resolve=>{worker.onmessage=e=>resolve(e.data);worker.onerror=()=>resolve('error');setTimeout(()=>resolve('timeout'),4000)});
    worker.terminate();
    const frame=document.createElement('iframe');
    const data=await new Promise(resolve=>{
      const finish=value=>{removeEventListener('message',receive);clearTimeout(timer);resolve(value)};
      const receive=e=>{if(e.source===frame.contentWindow&&e.data?.probe)finish(e.data)};
      const timer=setTimeout(()=>finish('timeout'),4500);
      addEventListener('message',receive);
      frame.src='data:text/html,'+encodeURIComponent('<script>const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone;const first=zone();setTimeout(()=>parent.postMessage({probe:true,first,later:zone()},"*"),800)</script>');
      document.body.append(frame);
    });
    frame.remove();
    return {workerZone,data,constructors:[Date,Intl.DateTimeFormat].map(c=>({name:c.name,linked:c.prototype.constructor===c,writable:Object.getOwnPropertyDescriptor(c,'prototype').writable}))};
   })()`);
   sameZone(probe.workerZone,'Asia/Kathmandu');
   sameZone(probe.data.later,'Asia/Kathmandu');
   for(const ctor of probe.constructors){assert.equal(ctor.linked,true);assert.equal(ctor.writable,false);}
   check('同源子页内联 Worker、data iframe 延迟读取、构造器（首读仅记录）',probe);
   const sameFrame=await run(`Array.from(document.querySelectorAll('iframe')).slice(0,2).map(f=>({zone:f.contentWindow.Intl.DateTimeFormat().resolvedOptions().timeZone,multi:new f.contentWindow.Date(2026,0,15,12,34,56,789).getTime()}))`);for(const f of sameFrame){sameZone(f.zone,'Asia/Kathmandu');assert.equal(f.multi,Date.UTC(2026,0,15,6,49,56,789));}
   const cross=await until(async()=>{const {targetInfos}=await cdp.call('Target.getTargets');return targetInfos.find(t=>t.type==='iframe'&&t.url.startsWith(other));},'跨源iframe目标');const crossSession=(await cdp.call('Target.attachToTarget',{targetId:cross.targetId,flatten:true})).sessionId;await until(()=>cdp.evaluate("Intl.DateTimeFormat().resolvedOptions().timeZone.startsWith('Asia/Kat')",crossSession),'跨源iframe配置');const crossZone=await cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone',crossSession);sameZone(crossZone,'Asia/Kathmandu');check('主页面、空白、同源与跨源iframe',{同源:sameFrame,跨源:crossZone});
   const strict=await newPage(origin+'/strict');await until(()=>cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone.startsWith("Asia/Kat")',strict.sid),'严格CSP配置');const strictWorker=await cdp.evaluate('runWorker("data")',strict.sid);assert.notEqual(strictWorker.timeout,true);if(strictWorker.zone)assert.equal(strictWorker.zone,baseline);else assert.ok(strictWorker.error);check('严格CSP下data转Blob的兼容边界',strictWorker);
   const isolated=await newPage(origin+'/isolated');assert.equal(await cdp.evaluate('crossOriginIsolated',isolated.sid),true);await until(()=>cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone.startsWith("Asia/Kat")',isolated.sid),'共享内存页面配置');const isolatedWorker=await cdp.evaluate('runWorker("blob")',isolated.sid);sameZone(isolatedWorker.zone,'Asia/Kathmandu');check('共享内存页面不挂起且新Worker可覆盖',isolatedWorker);
   const trusted=await newPage(origin+'/trusted');await until(()=>cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone.startsWith("Asia/Kat")',trusted.sid),'TrustedTypes页面配置');const trustedWorker=await cdp.evaluate('runWorker("url")',trusted.sid);assert.ok(trustedWorker.error);check('TrustedTypes原生构造限制保留',trustedWorker);
   // Suspend only this isolated extension's worker, never a user's browser.
   await cdp.call('Debugger.enable',{},bgSession);
   let delayed;
   try{
    const paused=ev('debugger; true');paused.catch(()=>{});
    await until(()=>cdp.events.some(e=>e.sessionId===bgSession&&e.method==='Debugger.paused'),'延迟测试后台已暂停',5000);
    delayed=await newPage(origin+'/delayed');
    await sleep(3500);
    await cdp.call('Debugger.resume',{},bgSession);
    await paused;
   }finally{await cdp.call('Debugger.disable',{},bgSession)}
   const delayedEarly=await cdp.evaluate('earlyWorkerPromise',delayed.sid);
   assert.equal(delayedEarly,baseline);
   await until(()=>cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone.startsWith("Asia/Kat")',delayed.sid),'超时后页面配置');
   check('早期Worker等待超时后未覆盖且页面可继续',{早期Worker:delayedEarly,页面:await cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone',delayed.sid)});
   const enhanced=await setZone('Asia/Kathmandu',true);assert.equal(enhanced.mode,'js');const status=await statusFor(tab);assert.ok(status.timezoneRuntime.warnings.some(s=>s.includes('BROWSER_TRUST_RESTRICTED')));assert.equal(status.failures?.length||0,0);check('普通扩展原生拒绝后保留JS时区',{网页:enhanced,后台:status.timezoneRuntime});
   // 此处只验证接管协调：使用可信测试控制器设置引擎，不代表普通扩展获准。
   await cdp.call('Emulation.setTimezoneOverride',{timezoneId:'Asia/Kathmandu'},page.sid);
   const payload={revision,sequence:Date.now()*1000,enabled:true,timezone:'Asia/Kathmandu',nativeEnhancement:true,nativeApplied:true,nativeSettled:true};
   await run(`window.dispatchEvent(new CustomEvent('__ipgeo_timezone_settings_v1',{detail:${JSON.stringify(JSON.stringify(payload))}}))`);assert.equal(await run('replies.at(-1).mode'),'engine');check('受控模拟原生接管',{说明:'可信测试控制器模拟成功；普通扩展仍被拒绝',结果:await run('replies.at(-1).mode')});
   await cdp.call('Emulation.setTimezoneOverride',{timezoneId:''},page.sid);await setZone('Asia/Kathmandu',false);
   await ev(`chrome.storage.local.set({extensionEnabled:false,configRevision:${++revision}})`);await until(async()=>{const s=await read();return s?.mode==='native'&&s.revision===revision;},'关闭时区恢复');assert.equal(await run('Intl.DateTimeFormat().resolvedOptions().timeZone'),baseline);check('总开关关闭后新读取恢复原生',await read());
   await ev(`chrome.storage.local.set({extensionEnabled:true,configRevision:${++revision}})`);await until(async()=>{const s=await read();return s?.mode==='js'&&s.revision===revision;},'重启JS时区');
   await ev('chrome.tabs.update('+tab.id+',{active:true})');await cdp.call('Page.bringToFront',{},page.sid);await until(()=>run('document.visibilityState==="visible"'),'定位页面可见');await cdp.call('Browser.grantPermissions',{origin,permissions:['geolocation']});const location=await run('new Promise(resolve=>{const timer=setTimeout(()=>resolve({error:"独立验收计时超时"}),7000);navigator.geolocation.getCurrentPosition(p=>{clearTimeout(timer);resolve({latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy});},e=>{clearTimeout(timer);resolve({error:e.code});},{timeout:5000});})');assert.ok(Math.abs(location.latitude-35)<0.001);assert.ok(Math.abs(location.longitude-139)<0.001);check('真实网页定位保持可用',location);
   await capturePanel();
   await require('./webrtc-browser.cjs')({profile,cdp,newPage,loaded,until,request,check});
   await require('./fallback-browser.cjs')({profile,cdp,origin,ev,newPage,request,until,check});
   entry.断言通过=true;
  }catch(error){entry.错误=error.stack||error.message;if(cdp&&backgroundSession){try{entry.失败后台状态=await cdp.evaluate("chrome.storage.local.get(['configRevision','pendingApplication'])",backgroundSession);entry.失败目标=await cdp.call('Target.getTargets');}catch{}}console.error(name+' 验收失败：'+error.message);}
  finally{if(cdp){try{await cdp.call('Browser.close');closed=await until(()=>child.exitCode!==null||child.signalCode!==null,'测试浏览器正常退出');}catch(error){entry.退出错误=error.message;}cdp.close();}if(closed){const resolved=path.resolve(profile);if(!resolved.startsWith(scratch+path.sep))throw Error('临时目录越界');try{await fs.rm(resolved,{recursive:true,maxRetries:8,retryDelay:250});entry.临时配置已清理=true;}catch(error){entry.清理错误=error.message;}}}
 }}finally{server.close();try{await fs.rmdir(scratch);report.临时根目录已清理=true;}catch(error){report.临时根目录已清理=false;report.清理错误=error.message;}report.测试期间源码未变=JSON.stringify(report.源文件SHA256)===JSON.stringify(await hashes());await fs.writeFile(path.join(reportDir,screenshotOnly?'screenshots.json':'native.json'),JSON.stringify(report,null,2)+'\n');}
 if(!report.测试期间源码未变||!report.临时根目录已清理||report.结果.some(x=>!x.断言通过||!x.临时配置已清理))process.exitCode=1;else console.log('隔离浏览器验收全部通过。');
}
main().catch(error=>{console.error('验收脚本失败：'+error.message);process.exitCode=1;});
