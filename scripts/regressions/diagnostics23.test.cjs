'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const plain=v=>JSON.parse(JSON.stringify(v));
function observed(h,extra={}){
 const actual={url:'https://example.com/a',timezone:'UTC',language:'fr-FR',languages:['fr-FR'],geolocation:{status:'not-tested'},...extra};
 h.chrome.scripting.executeScript=async o=>{assert.equal(o.world,'MAIN');assert.deepEqual(Array.from(o.target.frameIds),[0]);return [{result:actual}];};
 return actual;
}
const check=h=>h.run('runSelfCheck(1,"https://example.com/a",false)');
test('H alias identity is semantic, preserves input, and never equates zones by offset',async()=>{
 const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Kolkata'};
 const nativeZone=new Intl.DateTimeFormat('en',{timeZone:'Asia/Kolkata'}).resolvedOptions().timeZone;
 observed(h,{timezone:nativeZone});const r=await check(h);
 assert.equal(r.matches.timezone,true);assert.equal(r.configured.timezone,'Asia/Kolkata');assert.equal(r.actual.timezone,nativeZone);
 for(const [a,b,equivalent]of [['Asia/Kolkata','Asia/Calcutta',true],['UTC','Etc/UTC',true],['Asia/Shanghai','Asia/Taipei',false],['Asia/Kolkata','Asia/Colombo',false]]){
  const cmp=plain(h.run(`compareDiagnosticTimezones(${JSON.stringify(a)},${JSON.stringify(b)})`));
  assert.equal(cmp.equivalent,equivalent,`${a} / ${b}`);assert.equal(typeof cmp.method,'string');
 }
 // A modern engine may preserve the supplied spelling. Simulate ONLY that API behavior.
 h.run(`globalThis.originalDTF=Intl.DateTimeFormat;Intl.DateTimeFormat=function(locale,options){const real=new originalDTF(locale,options);return {resolvedOptions(){return {...real.resolvedOptions(),timeZone:options.timeZone};}};};globalThis.Temporal=undefined;`);
 assert.equal(h.run('compareDiagnosticTimezones("Asia/Kolkata","Asia/Calcutta").equivalent'),true);
 assert.equal(h.run('compareDiagnosticTimezones("UTC","Etc/UTC").equivalent'),true);
 assert.equal(h.run('compareDiagnosticTimezones("Asia/Shanghai","Asia/Taipei").equivalent'),false);
 assert.equal(h.run('compareDiagnosticTimezones("not/a-zone","not/a-zone").equivalent'),null);
 h.run('Intl.DateTimeFormat=originalDTF');
});
test('N5 shared per-axis degree tolerance explains site jitter and main-frame limits',async()=>{
 const h=harness();h.local.manualLocationConfig={enabled:true,latitude:12,longitude:23};
 const configured=plain(await h.run('getEnvironmentProfile("example.com")'));
 for(const [delta,expected]of [[0.0009,true],[0.0011,false]]){
  observed(h,{geolocation:{status:'success',latitude:configured.location.latitude+delta,longitude:configured.location.longitude,accuracy:50}});
  const r=await check(h);assert.equal(r.matches.location,expected);assert.equal(r.comparison.location.toleranceDegrees,0.001);
  assert.match(r.comparison.location.reason,/经纬度|纬度.*经度/);assert.match(r.comparison.location.reason,/不是.*米|非.*米/);assert.match(r.comparison.location.reason,/微偏移/);
  assert.match(r.scope,/主 frame/);assert.match(r.scope,/请求头.*iframe.*worker/);
 }
 observed(h);assert.equal((await check(h)).matches.location,null);
 h.local.extensionEnabled=false;observed(h,{geolocation:{status:'success',latitude:0,longitude:0}});
 assert.equal((await check(h)).matches.location,null);
 h.local.extensionEnabled=true;h.local.timezoneConfig={nativeEnhancement:true,enabled:false};h.local.languageConfig={enabled:false};
 const r=await check(h);assert.equal(r.applicability.timezone,false);assert.equal(r.applicability.language,false);assert.equal(r.matches.language,null);
});
test('N6 on-demand snapshot is allowlisted, read-only, and exposes identity only by explicit consent',async()=>{
 const h=harness();h.chrome.runtime.id='local-extension-identity';
 Object.assign(h.local,{configRevision:7,mapStylePreference:'3d',pendingApplication:{revision:7,state:'error',reason:'RUNTIME_APPLY_FAILED',url:'https://private.example/',error:'private stack',latitude:31}});
 h.session.applicationReport={rows:[{status:'failed',url:'https://private.example',tabId:1},{status:'synced',title:'private title'},{status:'failed'},{status:'https://malicious.example'}],counts:{failed:999},id:'secret-report'};
 const before=JSON.stringify([h.local,h.session,h.calls]);
 for(const api of [h.chrome.storage.local,h.chrome.storage.session])api.set=()=>{throw Error('snapshot attempted write');};
 h.chrome.scripting.executeScript=()=>{throw Error('snapshot requested page/geo');};
 h.chrome.privacy.network.webRTCIPHandlingPolicy.set=()=>{throw Error('snapshot wrote WebRTC');};
 const s=plain(await h.run('diagnosticSnapshot()'));
 assert.equal(s.version,h.chrome.runtime.getManifest().version);assert.equal(s.revision,7);assert.equal(s.enabled,true);
 assert.deepEqual(s.pendingApplication,{revision:7,state:'error',reason:'RUNTIME_APPLY_FAILED'});
 assert.equal(s.application.readStatus,'ok');assert.equal(s.application.total,4);assert.equal(s.application.counts.failed,2);assert.equal(s.application.counts.unknown,1);
 assert.deepEqual(s.map,{readStatus:'saved',storedPreference:'3d',effectivePreference:'3d'});assert.ok(Number.isFinite(Date.parse(s.checkedAt)));
 assert.doesNotMatch(JSON.stringify(s),/private|https:|latitude|longitude|rows|secret-report|local-extension|extensionId/);
 assert.equal(JSON.stringify([h.local,h.session,h.calls]),before);
 assert.equal((await h.run('diagnosticSnapshot({includeSensitive:"true"})')).extensionId,undefined);
 assert.equal((await h.run('diagnosticSnapshot({includeSensitive:true})')).extensionId,'local-extension-identity');
 h.run('globalThis.getApplicationReport=async()=>({rows:[{status:"blocked",url:"secret"}]})');
 assert.equal((await h.run('diagnosticSnapshot()')).application.counts.blocked,1);
});
test('N6 storage failures stay explicit and redact unknown pending/map/error values',async()=>{
 const h=harness();h.local.pendingApplication={revision:4,state:'https://secret.example',reason:'private error C:/Profile'};
 for(const [value,status,effective]of [[undefined,'missing','liberty'],['positron','invalid','liberty'],['bright','saved','bright'],['liberty','saved','liberty'],['3d','saved','3d'],['https://secret.example','invalid','liberty']]){
  if(value===undefined)delete h.local.mapStylePreference;else h.local.mapStylePreference=value;
  const s=await h.run('diagnosticSnapshot()');assert.equal(s.map.readStatus,status);assert.equal(s.map.effectivePreference,effective);assert.equal(s.pendingApplication.reason,'OTHER');assert.equal(s.pendingApplication.state,'unknown');assert.doesNotMatch(JSON.stringify(s),/secret|Profile|private/);
 }
 const get=h.chrome.storage.local.get;
 h.chrome.storage.local.get=keys=>keys==='mapStylePreference'?Promise.reject(Error('private map C:/Profile')):get(keys);
 h.run('globalThis.getApplicationReport=async()=>{throw Error("private application url")};');
 let s=await h.run('diagnosticSnapshot()');assert.equal(s.map.readStatus,'error');assert.equal(s.map.storedPreference,null);assert.equal(s.map.effectivePreference,null);assert.equal(s.revision,0);assert.equal(s.application.readStatus,'error');assert.equal(s.application.total,null);assert.doesNotMatch(JSON.stringify(s),/private|Profile/);
 h.chrome.storage.local.get=()=>Promise.reject(Error('private config failure'));
 s=await h.run('diagnosticSnapshot()');assert.equal(s.configReadStatus,'error');assert.equal(s.enabled,null);assert.equal(s.revision,null);
});
test('N6 new runtime deferred reason survives the safe pending summary',async()=>{
 const h=harness();h.local.pendingApplication={revision:2,state:'deferred',reason:'PAGE_APPLICATION_DEFERRED'};
 assert.deepEqual(plain((await h.run('diagnosticSnapshot()')).pendingApplication),h.local.pendingApplication);
});
test('legacy event redaction and clearing remain compatible; native Temporal branch is identifiable',async()=>{
 const h=harness();h.session.diagnostics=[{type:'selfcheck',reason:'SUCCESS',time:'2026-09-12T00:00:00Z',url:'secret'},{type:'private',reason:'https://secret.example',error:'private'}];
 let r=plain(await h.run('diagnosticReport()'));assert.equal(r.events.length,2);assert.doesNotMatch(JSON.stringify(r),/secret|private/);
 await h.run('recordDiagnostic("selfcheck","SUCCESS")');await h.run('clearDiagnostics()');r=await h.run('diagnosticReport()');assert.equal(r.events.length,0);
 if(h.run('typeof globalThis.Temporal?.ZonedDateTime')==='function')assert.equal(h.run('compareDiagnosticTimezones("Asia/Kolkata","Asia/Calcutta").method'),'temporal-timezone-equals');
});
test('G excluded and disabled pages preserve native readings without comparing spoofed values',async()=>{
 for(const mode of ['excluded','disabled']){
  const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};
  h.local.languageConfig={enabled:true,language:'en-US',languages:['en-US']};
  if(mode==='excluded')h.local.excludedDomains=['example.com'];else h.local.extensionEnabled=false;
  const actual=observed(h),r=await check(h);
  assert.equal(r.matches.timezone,null);assert.equal(r.matches.language,null);assert.equal(r.matches.languages,null);
  assert.deepEqual(plain(r.actual),actual);assert.equal(r.configured.timezone,'Asia/Tokyo');
  assert.equal(r.applicability.enabled,mode!=='disabled');assert.equal(r.applicability.inScope,mode!=='excluded');
  for(const capability of ['timezone','language','location'])assert.equal(r.applicability[capability],false);
  assert.match(r.applicability.reason,/不参与/);assert.equal(r.comparison.timezone.equivalent,null);
 }
});
