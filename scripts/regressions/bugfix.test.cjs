const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');
const {uiHarness}=require('./ui-harness.cjs');

// Evaluate actual emitted rules, not a second copy of the private-host predicate.
// This is a deterministic DNR-condition/priority model, NOT Chromium networking.
function dnrHarness(h){
 const sets={dynamic:new Map(),session:new Map()};
 for(const kind of Object.keys(sets))h.chrome.declarativeNetRequest[kind==='dynamic'?'updateDynamicRules':'updateSessionRules']=(o,cb)=>{
  for(const id of o.removeRuleIds||[])sets[kind].delete(id);
  for(const r of o.addRules||[]){assert.ok(!(r.condition.urlFilter&&r.condition.regexFilter));if(r.condition.regexFilter){assert.doesNotMatch(r.condition.regexFilter,/\(\?[=!<]|\\[1-9]/,'RE2 has no lookaround/backreferences');new RegExp(r.condition.regexFilter);}sets[kind].set(r.id,structuredClone(r));}cb();
 };
 const match=(r,request)=>{
  const c=r.condition,url=new URL(request.url),host=url.hostname.toLowerCase();
  const domain=d=>host===d||host.endsWith('.'+d);
  if(c.resourceTypes&&!c.resourceTypes.includes(request.type||'xmlhttprequest'))return false;
  if(c.tabIds&&!c.tabIds.includes(request.tabId??1))return false;
  if(c.excludedRequestDomains?.some(domain))return false;
  if(c.requestDomains&&!c.requestDomains.some(domain))return false;
  if(c.urlFilter){assert.equal(c.urlFilter,'|http');if(!url.href.startsWith('http'))return false;}
  if(c.regexFilter&&!new RegExp(c.regexFilter,c.isUrlFilterCaseSensitive?'':'i').test(url.href))return false;
  return true;
 };
 const rules=()=>[...sets.dynamic.values(),...sets.session.values()];
 const modifications=request=>{const matched=rules().filter(r=>match(r,request));const allow=Math.max(0,...matched.filter(r=>r.action.type==='allow').map(r=>r.priority));return matched.filter(r=>r.action.type==='modifyHeaders'&&r.priority>allow);};
 return {sets,rules,modifications,language:request=>modifications(request).some(r=>r.action.requestHeaders.some(x=>x.header.toLowerCase()==='accept-language'))};
}
test('2.2.1 DNR language target exclusions agree with scope on private IP and local hostname boundaries',async()=>{
 const privateHosts=['10.0.0.1','10.255.255.255','172.16.0.1','172.31.255.255','192.168.1.1','169.254.4.5','0.1.2.3','127.0.0.2','127.255.255.255','localhost','child.localhost','nas.local','nas.lan','nas.internal','nas.home','nas.corp','nas.local.','LOCALHOST.','[::]','[::1]','[0:0:0:0:0:0:0:1]','[fc00::1]','[fdff::1]','[fe80::1]','[febf::1]','[fc0::1]'];
 const publicHosts=['8.8.8.8','11.0.0.1','172.15.255.255','172.32.0.0','192.169.1.1','169.253.1.1','128.0.0.1','example.com','localhost.example.com','nas.local.example.com','10.0.0.1.example.com','x127.0.0.1.example.com','local','lan','internal','home','corp','[2001:4860:4860::8888]','[fe7f::1]','[fec0::1]','[::2]'];
 for(const mode of ['all','custom']){
  const h=harness(),d=dnrHarness(h);h.chrome.i18n={getAcceptLanguages:async()=>['fr-CA','fr']};h.tabs.set(2,{id:2,url:'https://outside.example/',status:'complete'});
  await h.run(`applyLanguageHeaderRules({...DEFAULT_LANGUAGE_CONFIG,enabled:true},true,{mode:'${mode}',domains:['example.com'],excludedDomains:['excluded.example']})`);
  for(const host of [...privateHosts,...publicHosts])for(const scheme of ['http','https']){
   const url=`${scheme}://${host}:8080/path?q=http://10.0.0.1/`,isPrivate=privateHosts.includes(host);
   assert.equal(h.run('isPrivateOrLocalHostname('+JSON.stringify(new URL(url).hostname)+')'),isPrivate,host+' scope baseline');
   const winners=d.modifications({url,tabId:1}).sort((a,b)=>b.priority-a.priority);
   assert.equal(winners[0]?.action.requestHeaders[0].value,isPrivate?'fr-CA,fr;q=0.9':h.run('DEFAULT_LANGUAGE_CONFIG.acceptLanguage'),mode+' '+url);
  }
  for(const url of ['https://excluded.example/','https://child.excluded.example/'])assert.equal(d.language({url}),false,url);
  for(const url of ['https://excluded.example.com/','https://10.0.0.1@example.com/','https://example.com/?host=localhost','https://example.com/10.0.0.1'])assert.equal(d.language({url}),true,url);
  assert.equal(d.language({url:'https://8.8.8.8/',tabId:2}),mode==='all','custom is tab-scoped');
  assert.equal(d.modifications({url:'https://user:pass@10.2.3.4/'}).sort((a,b)=>b.priority-a.priority)[0].action.requestHeaders[0].value,'fr-CA,fr;q=0.9');
  // Private restore changes only Accept-Language; unrelated headers survive.
  d.sets.dynamic.set(9000,{id:9000,priority:2,action:{type:'modifyHeaders',requestHeaders:[{header:'X-Unrelated',operation:'set',value:'yes'}]},condition:{urlFilter:'|http'}});
  assert.ok(d.modifications({url:'http://10.1.2.3/'}).some(r=>r.id===9000));
  await h.run('applyLanguageHeaderRules({...DEFAULT_LANGUAGE_CONFIG,enabled:false},true)');assert.equal(d.rules().length,1,'disable removes this feature only');
  await h.run('applyLanguageHeaderRules({...DEFAULT_LANGUAGE_CONFIG,enabled:true},false)');assert.equal(d.rules().length,1);
 }
});

async function presetUI(){
 const h=harness();h.local.locationPresets=[{name:'Home',latitude:1,longitude:2,timezone:'UTC'},{name:'Other',latitude:3,longitude:4,timezone:'Asia/Tokyo'}];
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('preset-editor').value='Home';await e('preset-editor').fire('change');return {h,u,e};
}
test('2.2.1 deleted preset leaves empty editor and cannot be resurrected by one Save',async()=>{
 const {h,u,e}=await presetUI();await e('preset-delete').fire('click');
 for(const id of ['preset-editor','preset-name','preset-lat','preset-lng','preset-timezone'])assert.equal(e(id).value,'',id);
 assert.equal(u.run('loadedPresetName'),'');assert.equal(u.run("dirty.has('presets')"),false);
 assert.match(e('state-presets').textContent,/新建|未选择/);
 await e('preset-save').fire('click');assert.deepEqual(h.local.locationPresets.map(p=>p.name),['Other']);
});
test('2.2.1 cancelled preset deletion preserves editor and stored record',async()=>{
 const {h,u,e}=await presetUI();assert.equal(e('state-presets').textContent,'已保存','selected preset state');u.ctx.confirm=()=>false;await e('preset-delete').fire('click');
 assert.equal(e('preset-name').value,'Home');assert.equal(e('preset-lat').value,'1');assert.equal(u.run('loadedPresetName'),'Home');assert.equal(h.local.locationPresets.length,2);assert.equal(e('state-presets').textContent,'已保存');
});
test('2.2.1 delete acknowledgement preserves newer typing or selection in the editable preset form',async()=>{
 for(const action of ['typing','selection']){
  const {h,u,e}=await presetUI();const send=u.ctx.chrome.runtime.sendMessage;let release;
  u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='presetDelete')release=()=>send(m,cb);else send(m,cb);};
  const flight=e('preset-delete').fire('click');await h.settle();assert.equal(e('preset-name').disabled,false);
  if(action==='typing'){e('preset-name').value='New draft';await e('preset-name').fire('input');e('preset-lat').value='9';await e('preset-lat').fire('input');}
  else {e('preset-editor').value='Other';await e('preset-editor').fire('change');}
  release();await flight;
  assert.equal(e('preset-name').value,action==='typing'?'New draft':'Other');assert.equal(e('preset-lat').value,action==='typing'?'9':'3');
  assert.equal(u.run('loadedPresetName'),action==='typing'?'':'Other');assert.equal(u.run("dirty.has('presets')"),action==='typing');
  if(action==='typing'){assert.match(e('state-presets').textContent,/未保存/);await e('preset-save').fire('click');assert.deepEqual(h.local.locationPresets.map(p=>p.name),['Other','New draft']);}
 }
});

test('2.2.1 attachment evidence survives draft and production save-only pending; measured evidence expires',async()=>{
 const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};
 await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 h.chrome.scripting.executeScript=async()=>[{result:{url:h.tabs.get(1).url,timezone:'UTC',language:'en-US',languages:['en-US'],geolocation:{status:'not-tested'}}}];
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 assert.equal(e('environment-state').className,'state-success');
 await e('self-check').fire('click');assert.equal(e('actual-timezone').className,'state-success');
 e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');
 assert.equal(e('environment-state').className,'state-success','draft is not a CDP detach');
 assert.equal(e('actual-timezone').className,'state-neutral');
 await e('save-environment').fire('click');
 assert.ok(h.local.pendingApplication);assert.equal(h.reloads().length,0);
 assert.equal(e('environment-state').className,'state-success');assert.match(e('environment-state').textContent,/已连接/);
 assert.equal(e('actual-timezone').className,'state-neutral');assert.notEqual(e('configured-timezone').className,'state-success');
});

test('2.2.1 pending status cannot mask attachment errors or manufacture an attachment error',async()=>{
 for(const mode of ['attached','blocked','error','fallback','disabled','excluded','unsupported'])for(const pendingState of ['pending','error']){
  const h=harness();h.local.pendingApplication={state:pendingState,reason:'test saved config'};
  if(mode==='attached'){h.attached.add(1);h.run('attachedTabIds.add(1)');}
  if(mode==='blocked'||mode==='error')h.run(`setDebuggerState(1,'${mode}','permission denied')`);
  if(mode==='fallback')h.run('fallbackSpoofTabs.set(1,"https://example.com/a")');
  if(mode==='disabled')h.local.extensionEnabled=false;
  if(mode==='excluded')h.local.excludedDomains=['example.com'];
  if(mode==='unsupported')h.tabs.get(1).url='chrome://settings/';
  const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
  assert.equal(e('environment-state').className,['blocked','error','fallback'].includes(mode)?'state-error':mode==='attached'?'state-success':'state-neutral',mode+'/'+pendingState);
  assert.equal(e('pending').className,pendingState==='error'?'state-error':'state-neutral','pending has its own tone');
 }
});
