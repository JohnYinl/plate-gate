'use strict';
const assert=require('node:assert/strict');
module.exports=async({panel,cdp,newPage,origin,other,until,ev,check,rpc,request,statusFor})=>{
 const run=expr=>cdp.evaluate(expr.replaceAll("$('","document.getElementById('"),panel.sid);

 assert.equal(await run("$('map-frame').getAttribute('src')"),null);
 const geoFields=await run(`(()=>{
  document.querySelectorAll('nav button')[1].click();
  $('fold-environment').open=true;$('fold-precision').open=true;
  const set=(name,value)=>{const el=$('geo-'+name);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
  set('accuracy','range');set('position','approximate');
  const visible=['max-row','area','radius','cadence'].every(id=>$('geo-'+id).getBoundingClientRect().width>0);
  const width=document.documentElement.scrollWidth;
  set('accuracy','fixed');set('position','site');
  $('undo-environment').click();$('fold-precision').open=false;
  return {visible,width,fits:width<=innerWidth};
 })()`);
 assert.ok(geoFields.visible && geoFields.fits,JSON.stringify(geoFields));
 check('侧栏精度设置展开及撤销',geoFields);
 const layout=await run(`(()=>{
 document.querySelectorAll('nav button')[1].click();$('fold-presets').open=true;
 for(const [field,v] of Object.entries({name:'Japan',lat:'35',lng:'139',timezone:'Asia/Tokyo','language-mode':'custom',languages:'ja-JP, ja',header:'ja-JP,ja;q=0.9'})){
 const e=$('preset-'+field);e.value=v;e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));
 }
 $('preset-save').click();return document.documentElement.scrollWidth<=innerWidth&&!$('preset-language-fields').hidden;
 })()`);
 assert.ok(layout);
 await until(()=>run("Array.from($('preset-quick').options).some(p=>p.value==='Japan')&&!$('preset-save').disabled"),'保存预设');
 const summary=await run(`(()=>{document.querySelectorAll('nav button')[0].click();$('preset-quick').value='Japan';$('preset-quick').dispatchEvent(new Event('change'));$('apply-preset').click();return $('plan-preview').textContent;})()`);
 assert.match(summary,/ja-JP/);
 await until(()=>run("!$('apply-preset').disabled"),'应用地域预设');
 await until(async()=>{const {config}=await request({op:'snapshot'});return config.timezoneConfig.timezone==='Asia/Tokyo'&&config.languageConfig.language==='ja-JP'},'预设写入');
 check('侧栏保存、预览、应用预设与策略回读',{summary,layout});
 const a=await newPage(origin+'/bench'),b=await newPage(other+'/bench');
 const initial=[];
 const sample=async p=>{
  initial.push(await cdp.evaluate("({language:navigator.language,zone:Intl.DateTimeFormat().resolvedOptions().timeZone})",p.sid));
  const url=await cdp.evaluate('location.href',p.sid);
  await until(()=>cdp.evaluate("navigator.language==='ja-JP'",p.sid),'等待当前页语言送达');
  await until(()=>cdp.evaluate("Intl.DateTimeFormat().resolvedOptions().timeZone==='Asia/Tokyo'",p.sid),'等待网页时区');
  return cdp.evaluate("fetch('/header').then(r=>r.text()).then(header=>({header,language:navigator.language,zone:Intl.DateTimeFormat().resolvedOptions().timeZone}))",p.sid);
 };
 const both=await Promise.all([sample(a),sample(b)]);
 for(const item of both){assert.equal(item.language,'ja-JP');assert.match(item.header,/^ja-JP/);}
 check('不同站点回读全局预设及本地服务收到的请求头',both);
 const target=async url=>(await request({op:'targets'})).tabs.find(t=>t.url===url);
 const siteA=await target(origin+'/bench'),siteB=await target(other+'/bench');
 const localeRestricted=(await statusFor(siteA)).browserRestriction?.locale===true;
 check('新建页初始样本及区域设置限制',{initial:initial.slice(),localeRestricted,intl:await cdp.evaluate('Intl.DateTimeFormat().resolvedOptions().locale',a.sid)});
 const readPolicy=async()=>{
  const data=await request({op:'snapshot'});
  const targets=await Promise.all([siteA,siteB].map(async t=>{
   const state=await statusFor(t);
   return {active:state.enabled&&state.inScope,revision:state.profile.revision};
  }));
  return {revision:data.revision,restriction:data.pendingApplication?.reason||null,targets};
 };
 const before=await readPolicy();
 const exclude=async()=>{
   const saved=await request({op:'snapshot'});
   const result=await rpc({op:'exclude',revision:saved.revision,tabId:siteB.id,url:siteB.url});
   if(result.status!=='ok'){
    const report=(await request({op:'applicationReport'})).report;
    const failed=report?.rows.filter(r=>r.status==='failed');
    assert.ok(result.saved&&result.pendingApplication?.reason==='BROWSER_TRUST_RESTRICTED'&&
      failed?.length&&failed.every(r=>r.reason==='BROWSER_TRUST_RESTRICTED'&&!r.retryable)&&localeRestricted,JSON.stringify(result));
   }
   return result.revision;
 };
 const rev=await exclude();
 const after=await readPolicy();assert.equal(rev,before.revision+1);
 assert.deepEqual(after.targets,[{active:true,revision:rev},{active:false,revision:rev}]);
 const excludedPage=await newPage(other+'/bench?excluded=1');
 const excluded=await cdp.evaluate("fetch('/header').then(r=>r.text()).then(header=>({header,language:navigator.language,zone:Intl.DateTimeFormat().resolvedOptions().timeZone}))",excludedPage.sid);
 const nativeZone=await ev("Intl.DateTimeFormat().resolvedOptions().timeZone");
 assert.equal(excluded.zone,nativeZone);
 assert.equal(excluded.language,await ev('navigator.language'));
 assert.doesNotMatch(excluded.header,/^ja-JP/);
 const kept=await sample(a);assert.equal(kept.header,both[0].header);
 const restoredRevision=await exclude();
 assert.equal(restoredRevision,rev+1);
 const restored=await sample(await newPage(other+'/bench?restored=1'));
 assert.deepEqual(restored,both[1]);
 check('双站点排除和恢复，核对新页面、服务器请求头及设置版本',{before,after,excluded,kept,restoredRevision,restored});
};
