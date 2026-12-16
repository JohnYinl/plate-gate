const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');
const {uiHarness}=require('./ui-harness.cjs');
function watchDisabled(el){
 let current=el.disabled;const writes=[];
 Object.defineProperty(el,'disabled',{get:()=>current,set:v=>{writes.push(v);current=v;},configurable:true});
 return writes;
}
test('2.1 continuous input and composition never temporarily disable the edited field',async()=>{
 const u=uiHarness(harness());await u.start();
 for(const [id,sequence]of [
  ['timezone',['E','Eu','Europe/','Europe/Paris']],['manual-lat',['-','-4','-48.','-48.85']],
  ['manual-lng',['2','2.','2.35']],['timezone-search',['巴','巴黎']],['language-search',['日','日本']]
 ]){
  const el=u.elements.get(id),writes=watchDisabled(el);let focusCalls=0;el.focus=()=>focusCalls++;
  await el.fire('compositionstart');
  for(const value of sequence){el.value=value;await el.fire('compositionupdate');const flight=el.fire('input');await flight;}
  await el.fire('compositionend');await el.fire('change');
  assert.equal(writes.includes(true),false,id+' must never be disabled, even within an awaited handler');
  assert.equal(el.value,sequence.at(-1));assert.equal(focusCalls,0,'no focus workaround');
 }
 assert.equal(u.elements.get('timezone-mode').value,'manual');assert.equal(u.elements.get('manual-enabled').checked,true);
 assert.ok(u.elements.get('timezone-picker').children.some(x=>x.value==='Europe/Paris'));
 assert.ok(u.elements.get('language-preset').children.some(x=>x.value==='ja-JP'));
});
test('2.1 button clicks stay deduplicated even if render enables an in-flight button',async()=>{
 const u=uiHarness(harness());await u.start();const el=u.elements.get('read-diagnostics'),writes=watchDisabled(el);
 const callbacks=[];u.ctx.chrome.runtime.sendMessage=(m,cb)=>callbacks.push(cb);
 const first=el.fire('click');assert.equal(el.disabled,true);assert.equal(callbacks.length,1);
 const duplicate=el.fire('click');assert.equal(callbacks.length,1,'disabled button cannot dispatch duplicate work');await duplicate;
 el.disabled=false;const renderedDuplicate=el.fire('click');assert.equal(callbacks.length,1,'in-flight guard survives another render');await renderedDuplicate;
 callbacks[0]({status:'error',message:'diagnostics failed'});await first;
 assert.equal(el.disabled,false);assert.match(u.elements.get('notice').textContent,/diagnostics failed/);assert.ok(writes.includes(true));
 const retry=el.fire('click');assert.equal(callbacks.length,2);callbacks[1]({status:'ok',report:{ok:true}});await retry;
 assert.equal(el.disabled,false);assert.match(u.elements.get('diagnostic-report').value,/"ok": true/);
});
test('2.1 checkbox select and file change handlers never disable their control, including async errors',async()=>{
 const u=uiHarness(harness());await u.start();
 for(const [id,value]of [['timezone-picker','Europe/Paris'],['language-preset','ja-JP'],['preset-editor',''],['target','1']]){
  const el=u.elements.get(id),writes=watchDisabled(el);el.value=value;await el.fire('change');assert.deepEqual(writes,[],id);
 }
 const enabled=u.elements.get('enabled'),enabledWrites=watchDisabled(enabled);let finish;
 u.ctx.chrome.runtime.sendMessage=(m,cb)=>{finish=cb;};
 const change=enabled.fire('change');assert.deepEqual(enabledWrites,[]);finish({status:'error',message:'enable failed'});await change;
 assert.deepEqual(enabledWrites,[]);assert.match(u.elements.get('notice').textContent,/enable failed/);
 const file=u.elements.get('import-file'),fileWrites=watchDisabled(file);let reject;
 file.files=[{size:10,text:()=>new Promise((_,r)=>reject=r)}];const flight=file.fire('change');assert.deepEqual(fileWrites,[]);
 reject(Error('file failed'));await flight;assert.deepEqual(fileWrites,[]);assert.match(u.elements.get('notice').textContent,/file failed/);
});
test('2.1 apply-pending error restores current pending and enabled state, not the click-time state',async()=>{
 for(const [pending,enabled,disabled]of [[null,true,true],[{reason:'new pending'},false,true],[{reason:'new pending'},true,false]]){
  const u=uiHarness(harness());await u.start();u.run('uiState.pendingApplication={reason:"initial"};uiState.enabled=true;render(uiState)');
  const el=u.elements.get('apply-pending');let finish;u.ctx.chrome.runtime.sendMessage=(m,cb)=>finish=cb;
  const flight=el.fire('click');assert.equal(el.disabled,true);
  u.run('uiState.pendingApplication='+JSON.stringify(pending)+';uiState.enabled='+enabled+';render(uiState)');
  finish({status:'error',message:'apply failed'});await flight;
  assert.equal(el.disabled,disabled,JSON.stringify({pending,enabled}));assert.match(u.elements.get('notice').textContent,/apply failed/);
 }
});
test('2.1 confirm-import error restores current preview eligibility',async()=>{
 for(const invalidate of [false,true]){
  const u=uiHarness(harness());await u.start();u.run('preview={config:uiState.config,revision:uiState.revision};$("confirm-import").disabled=false');
  const el=u.elements.get('confirm-import');let finish;u.ctx.chrome.runtime.sendMessage=(m,cb)=>finish=cb;
  const flight=el.fire('click');assert.equal(el.disabled,true);if(invalidate)u.run('preview=null');
  finish({status:'error',message:'import failed'});await flight;
  assert.equal(el.disabled,invalidate);assert.match(u.elements.get('notice').textContent,/import failed/);
 }
});
test('2.1 icon entry uses sidePanel behavior and retires popup/options',async()=>{
 const fs=require('node:fs'),path=require('node:path');const root=path.join(__dirname,'../../src');const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
 assert.equal(m.version,'2.11.0');assert.equal(m.side_panel.default_path,'sidepanel.html');assert.ok(m.permissions.includes('sidePanel'));assert.equal(m.action.default_popup,undefined);assert.equal(m.options_page,undefined);
 const h=harness();let behavior;h.chrome.sidePanel={setPanelBehavior:async v=>behavior=v};await h.run('initializeSidePanel()');assert.equal(behavior.openPanelOnActionClick,true);
 assert.equal(fs.existsSync(path.join(root,'popup.html')),false);assert.equal(fs.existsSync(path.join(root,'options.html')),false);
});
test('2.1 editing fixed timezone and coordinates makes actual production profile use them',async()=>{
 const h=harness();h.local.lastIPLocation={latitude:35,longitude:139,timezone:'Asia/Tokyo'};
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 for(const [id,v]of [['timezone','Europe/Paris'],['manual-lat','48.85'],['manual-lng','2.35']]){e(id).value=v;await e(id).fire('input');}
 await e('save-environment').fire('click');
 const p=await h.run('getEnvironmentProfile("example.com")');
 assert.equal(p.timezone,'Europe/Paris','typed fixed zone must not remain auto IP Tokyo');
 assert.ok(Math.abs(p.location.latitude-48.85)<0.001,'typed coordinates must not remain IP Tokyo');
 assert.equal(h.local.timezoneConfig.mode,'manual');assert.equal(h.local.manualLocationConfig.enabled,true);
});

test('2.1 full searchable timezone list and language presets populate real form',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 const zones=Array.from(u.run('timezoneEntries()'),x=>x[0]);
 for(const z of ['UTC','America/Los_Angeles','America/New_York','America/Chicago','Europe/London','Europe/Berlin','Europe/Paris','Asia/Shanghai','Asia/Hong_Kong','Asia/Tokyo','Asia/Seoul','Asia/Singapore','Australia/Sydney'])assert.ok(zones.includes(z),z);
 assert.ok(zones.length>100);e('timezone-search').value='巴黎';await e('timezone-search').fire('input');assert.ok(e('timezone-picker').children.some(x=>x.value==='Europe/Paris'));
 e('language-preset').value='ja-JP';await e('language-preset').fire('change');assert.equal(e('languages').value,'ja-JP,ja,en');assert.equal(e('language-enabled').checked,true);
 await e('save-environment').fire('click');assert.equal(h.local.languageConfig.language,'ja-JP');
});

test('2.1 save and apply carries UI values through CDP and safely defers loading pages',async()=>{
 for(const loading of [false,true]){
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');const commands=[];const send=h.chrome.debugger.sendCommand;h.chrome.debugger.sendCommand=(s,m,p,cb)=>{commands.push([m,p]);return send(s,m,p,cb);};
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 for(const [id,v]of [['timezone','Europe/Paris'],['manual-lat','48.85'],['manual-lng','2.35']]){e(id).value=v;await e(id).fire('input');}
 if(loading)h.tabs.get(1).status='loading';assert.ok(e('save-apply-environment'),'primary save/apply entry');await e('save-apply-environment').fire('click');
 assert.ok(commands.some(([m,p])=>m==='Emulation.setTimezoneOverride'&&p.timezoneId==='Europe/Paris'));
 assert.ok(commands.some(([m,p])=>m==='Emulation.setGeolocationOverride'&&Math.abs(p.latitude-48.85)<0.001));
 assert.equal(h.reloads().length,loading?0:1);if(loading){await h.update({status:'complete'});assert.equal(h.reloads().length,1);}
 h.run('fetch=async()=>({ok:true,json:async()=>({latitude:1,longitude:2,timezone:"Asia/Tokyo"})})');await h.run('updateGeolocation(true)');assert.equal((await h.run('getEnvironmentProfile("example.com")')).timezone,'Europe/Paris');
 }
});
test('2.1 disabled save and apply says saved but not applied',async()=>{
 const h=harness();h.local.extensionEnabled=false;const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('timezone').value='UTC';await e('timezone').fire('input');assert.ok(e('save-apply-environment'));await e('save-apply-environment').fire('click');assert.equal(h.local.timezoneConfig.timezone,'UTC');assert.equal(h.reloads().length,0);assert.match(e('notice').textContent,/未启用/);assert.doesNotMatch(e('pending').textContent,/新请求\/引擎值已同步/);
});

test('2.1 active tab and navigation follow this window without replacing global draft',async()=>{
 const h=harness();let active=1;h.tabs.set(2,{id:2,url:'https://other.example/b',status:'complete'});const query=h.chrome.tabs.query;h.chrome.tabs.query=async q=>q.active?[h.tabs.get(active)]:query(q);
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('manual-lat').value='25';await e('manual-lat').fire('input');
 active=2;await u.uiEvents.onActivated({tabId:2,windowId:1});await h.settle();assert.equal(u.run('target.id'),2);assert.equal(e('manual-lat').value,'25');assert.equal(u.run("dirty.has('environment')"),true);
 h.tabs.get(2).url='https://other.example/c';await u.run('followActiveTarget()');assert.equal(u.run('target.url'),'https://other.example/c');
 h.tabs.get(2).url='chrome://settings';await u.run('followActiveTarget()');assert.equal(u.run('target'),null);assert.equal(e('repair').disabled,true);assert.equal(e('manual-lat').value,'25');
});

test('2.1 section expansion is remembered independently of configuration revision',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const d=u.elements.get('fold-webrtc');assert.ok(d);d.open=true;await d.fire('toggle');assert.equal(h.local.panelExpansion['fold-webrtc'],true);assert.equal(h.local.configRevision,undefined);
 const v=uiHarness(h);await v.start();assert.equal(v.elements.get('fold-webrtc').open,true);
});

test('2.1 language search finds friendly names without raw header editing',async()=>{
 const u=uiHarness(harness());await u.start();const e=id=>u.elements.get(id);assert.ok(e('language-search'));e('language-search').value='日本';await e('language-search').fire('input');assert.ok(e('language-preset').children.some(x=>x.value==='ja-JP'));assert.equal(e('language-preset').children.some(x=>x.value==='fr-FR'),false);
});
test('2.1 timezone fallback retains all original choices and arbitrary IANA validates',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();u.run('Intl.supportedValuesOf=undefined');assert.equal(u.run('timezoneEntries().length'),13);
 const doc=await h.run('exportConfiguration()');doc.config.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Pacific/Chatham'};h.run('globalThis.doc='+JSON.stringify(doc));assert.equal(h.run('validateConfigurationDocument(doc).timezoneConfig.timezone'),'Pacific/Chatham');
});

test('2.1 in-flight IP response cannot overwrite saved fixed UI values',async()=>{
 const h=harness();h.run('globalThis.release=null;fetch=()=>new Promise(r=>release=()=>r({ok:true,json:async()=>({latitude:35,longitude:139,timezone:"Asia/Tokyo"})}))');const flight=h.run('updateGeolocation(true)');await h.settle();
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);for(const [id,v]of [['timezone','Europe/Paris'],['manual-lat','48.85'],['manual-lng','2.35']]){e(id).value=v;await e(id).fire('input');}await e('save-apply-environment').fire('click');h.run('release()');assert.equal((await flight).error,'SUPERSEDED');
 const profile=await h.run('getEnvironmentProfile("example.com")');assert.equal(profile.timezone,'Europe/Paris');assert.ok(Math.abs(profile.location.latitude-48.85)<0.001);
});
test('2.1 excluded target save gives explicit reason instead of implying page success',async()=>{
 const h=harness();h.local.excludedDomains=['example.com'];const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('timezone').value='UTC';await e('timezone').fire('input');await e('save-apply-environment').fire('click');assert.match(e('notice').textContent,/排除/);assert.equal(h.reloads().length,0);
});
