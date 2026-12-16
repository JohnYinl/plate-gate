const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');
test('review R1 cancelled preset switch retains loaded edit target',async()=>{
 const h=harness();h.local.locationPresets=[{name:'A',latitude:1,longitude:2,timezone:'UTC'},{name:'B',latitude:3,longitude:4,timezone:'UTC'}];
 const u=require('./ui-harness.cjs').uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 e('preset-editor').value='A';await e('preset-editor').fire('change');e('preset-lat').value='9';await e('preset-lat').fire('input');
 u.run('confirm=()=>false');e('preset-editor').value='B';await e('preset-editor').fire('change');assert.equal(e('preset-editor').value,'A');
 e('preset-name').value='C';await e('preset-name').fire('input');await e('preset-save').fire('click');
 assert.deepEqual(h.local.locationPresets,[{name:'C',latitude:9,longitude:2,timezone:'UTC'},{name:'B',latitude:3,longitude:4,timezone:'UTC'}]);
});
test('review R2 saved network refusal recovers revision and active retry with storage events',async()=>{
 const h=harness();const u=require('./ui-harness.cjs').uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 const set=h.chrome.storage.local.set;const events=[];
 h.chrome.storage.local.set=async v=>{const changes=Object.fromEntries(Object.entries(v).map(([k,newValue])=>[k,{oldValue:structuredClone(h.local[k]),newValue:structuredClone(newValue)}]));await set(v);events.push(changes);await u.change(changes);};
 h.chrome.privacy.network.webRTCIPHandlingPolicy.set=(o,cb)=>{h.chrome.runtime.lastError={message:'policy denied'};cb();h.chrome.runtime.lastError=null;};
 e('language').value='draft-not-saved';await e('language').fire('input');e('webrtc-mode').value='compatible';await e('webrtc-mode').fire('input');e('webrtc-confirm').checked=true;
 await e('save-webrtc').fire('click');assert.equal(h.local.configRevision,1);assert.equal(h.local.webRtcApplication.state,'error');assert.equal(u.run('uiState.revision'),1);assert.match(e('state-webrtc').textContent,/失败/);assert.match(e('notice').textContent,/已保存/);assert.equal(e('webrtc-mode').value,'compatible');assert.equal(e('language').value,'draft-not-saved');assert.equal(u.run("dirty.has('webrtc')"),true);assert.ok(events.some(c=>c.configRevision));
 let applied=0;h.chrome.privacy.network.webRTCIPHandlingPolicy.set=(o,cb)=>{applied++;h.chrome.privacy.network.webRTCIPHandlingPolicy.accept(o,cb);};e('webrtc-confirm').checked=true;await e('save-webrtc').fire('click');assert.equal(applied,1);assert.equal(h.local.webRtcApplication.state,'applied');assert.equal(e('apply-pending').disabled,true);assert.equal(e('language').value,'draft-not-saved');assert.doesNotMatch(e('notice').textContent,/冲突/);
});
test('review R3 genuine legacy manual storage is never restored as confirmed IP',async()=>{
 const h=harness();Object.assign(h.local,{manualLocationConfig:{enabled:true,latitude:10,longitude:20},timezoneConfig:{enabled:true,mode:'manual',timezone:'UTC'},lastLocation:{latitude:10,longitude:20,timezone:'UTC',country:'old',updateTime:'2026-01-01T00:00:00Z'}});
 assert.equal(h.local.lastIPLocation,undefined);assert.equal(h.local.geoStatus,undefined);
 const u=require('./ui-harness.cjs').uiHarness(h);await u.start();await u.elements.get('auto-location').fire('click');
 const profile=await h.run('getEnvironmentProfile("example.com")');assert.equal(profile.location,null);assert.doesNotMatch(u.elements.get('location-summary').textContent,/10, 20/);assert.equal(h.local.geoStatus.source,'legacy-manual');assert.equal(h.local.geoStatus.lastSuccessAt,undefined);assert.equal(h.local.lastLocation.latitude,10);
 h.run('fetch=async()=>({ok:true,json:async()=>({latitude:12,longitude:34,timezone:"Asia/Tokyo"})})');await u.elements.get('refresh-geo').fire('click');assert.equal(h.local.lastIPLocation.latitude,12);assert.match(u.elements.get('location-summary').textContent,/12, 34/);
});
test('review R4 identical import with open-page consent consumes pending safely',async()=>{
 for(const loading of [false,true]){
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');const c=(await h.run('readConfiguration()')).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.run('globalThis.c='+JSON.stringify(c));await h.run('commitConfiguration(c,0,{applyOpenTabs:false})');assert.equal(h.reloads().length,0);
 const u=require('./ui-harness.cjs').uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('import-text').value=JSON.stringify(await h.run('exportConfiguration()'));await e('import-text').fire('input');await e('preview-import').fire('click');assert.equal(u.run('preview.changes.length'),0);e('import-open-tabs').checked=true;if(loading)h.tabs.get(1).status='loading';await e('confirm-import').fire('click');assert.equal(h.local.configRevision,1);assert.equal(h.local.pendingApplication,null);assert.equal(h.reloads().length,loading?0:1);if(loading){await h.update({status:'complete'});assert.equal(h.reloads().length,1);}
 }
});
test('review UI sidebar width is capped by scrollbar-reduced client width without hiding overflow',()=>{
 const fs=require('node:fs'),path=require('node:path');const css=fs.readFileSync(path.join(__dirname,'../../src/ui.css'),'utf8');const rule=css.match(/body\[data-page=sidepanel\]\{([^}]+)\}/)[1];
 assert.match(rule,/(?:^|;)width:100%(?:;|$)/);assert.match(rule,/(?:^|;)max-width:100%(?:;|$)/);assert.doesNotMatch(css,/overflow-x\s*:\s*hidden/);
});
test('geo single flight, metadata and failed checks keep last success',async()=>{
 const h=harness();h.run('globalThis.count=0; fetch=async()=>{count++;return {ok:true,json:async()=>({latitude:0,longitude:0,timezone:"UTC"})}}');
 await h.run('Promise.all([updateGeolocation(),updateGeolocation(true),updateGeolocation()])');
 assert.equal(h.run('count'),1);assert.equal(h.local.geoStatus.source,'ipwho.is');assert.ok(h.local.geoStatus.lastCheckedAt);assert.equal(h.local.geoStatus.stale,false);
 const success=h.local.geoStatus.lastSuccessAt;h.run('fetch=async()=>{throw Error("secret host password")};');
 await h.run('updateGeolocation(true)');assert.equal(h.local.lastLocation.latitude,0);assert.equal(h.local.geoStatus.lastSuccessAt,success);assert.equal(h.local.geoStatus.stale,true);assert.equal(JSON.stringify(h.local.geoStatus).includes('secret'),false);
});
test('configuration schema rejects unknown fields and roundtrips configuration only',async()=>{
 const h=harness();const c=await h.run('readConfiguration()');assert.equal(c.revision,0);assert.ok(c.config.locationPresets);
 const doc=await h.run('exportConfiguration()');assert.equal(doc.schemaVersion,5);assert.equal('lastLocation' in doc.config,false);
 h.run('globalThis.doc='+JSON.stringify(doc));assert.equal(h.run('validateConfigurationDocument(doc).timezoneConfig.mode'),'auto');
 for(const code of ['doc.schemaVersion=6','doc.config.lastLocation={}','doc.config.manualLocationConfig={enabled:true,latitude:null,longitude:0}','doc.config.timezoneConfig={nativeEnhancement:true,enabled:true,mode:"manual",timezone:"fake/time"}','doc.config.excludedDomains=["https://example.com/path"]']) {
 h.run('doc='+JSON.stringify(doc));h.run(code);assert.throws(()=>h.run('validateConfigurationDocument(doc)'));
 }
});
test('import preview readonly; confirmed commit preserves network, syncs engine without reload and rejects stale revision',async()=>{
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');let headers=0;h.chrome.declarativeNetRequest.updateDynamicRules=(o,cb)=>{headers++;cb();};
 h.run('globalThis.doc=null');const doc=await h.run('exportConfiguration()');doc.config.languageConfig.enabled=true;doc.config.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};doc.config.webRtcConfig.globalMode='off';h.run('doc='+JSON.stringify(doc));
 const preview=await h.run('previewConfigurationImport(JSON.stringify(doc))');assert.equal(h.local.configRevision,undefined);assert.ok(preview.changes.includes('webRtcConfig'));
 const result=await h.run('commitConfiguration(doc.config,0,{webRtcConfirmed:false,applyOpenTabs:false})');assert.equal(result.revision,1);assert.equal(h.local.proxyConfig,undefined);assert.equal(h.local.webRtcConfig.globalMode,'strict');assert.equal(h.reloads().length,0);assert.ok(headers>0);assert.ok(h.local.pendingApplication);
 await assert.rejects(h.run('commitConfiguration(doc.config,0,{})'),/冲突/);
 await h.run('applyPendingConfiguration(1)');assert.equal(h.reloads().length,1);assert.equal(h.local.pendingApplication,null);
});
test('MAIN probe targets only frame zero, binds URL and never auto requests geolocation',async()=>{
 const h=harness();let injected;h.chrome.scripting.executeScript=async spec=>{injected=spec;return [{frameId:0,result:{url:'https://example.com/a',timezone:'UTC',language:'en-US',languages:['en-US'],geolocation:{status:'not-tested'}}}];};
 const r=await h.run('runSelfCheck(1,"https://example.com/a",false)');assert.equal(injected.world,'MAIN');assert.deepEqual(Array.from(injected.target.frameIds),[0]);assert.equal(injected.args[0],false);assert.equal(r.actual.timezone,'UTC');
 h.chrome.scripting.executeScript=async()=>{h.tabs.get(1).url='https://other.example/';return [{result:{url:'https://example.com/a'}}];};await assert.rejects(h.run('runSelfCheck(1,"https://example.com/a",false)'),/导航/);
 h.tabs.get(1).url='chrome://settings/';await assert.rejects(h.run('runSelfCheck(1,"chrome://settings/",false)'),/http/);
});
test('diagnostics is a bounded session whitelist, not browser history',async()=>{
 const h=harness();for(let i=0;i<105;i++)await h.run('recordDiagnostic("geo","TIMEOUT",{url:"https://secret/",latitude:12,password:"secret"})');
 const r=await h.run('diagnosticReport()');assert.equal(r.events.length,100);assert.equal(JSON.stringify(r).includes('secret'),false);assert.equal(JSON.stringify(r).includes('latitude'),false);await h.run('clearDiagnostics()');assert.equal((await h.run('diagnosticReport()')).events.length,0);
});
test('presets save without apply, apply keeps language and pins timezone, stale mutations fail',async()=>{
 const h=harness();const send=request=>new Promise((r,reject)=>{const handled=h.events.message({action:'v2',...request},{},r);if(!handled)reject(Error('v2 handler missing'));});
 const before=await send({op:'snapshot'});assert.equal(before.status,'ok');
 const preset={name:'赤道',latitude:0,longitude:0,timezone:'UTC'};
 let r=await send({op:'presetSave',preset,revision:0});assert.equal(r.status,'ok');assert.equal(h.local.manualLocationConfig.enabled,false);assert.equal(h.reloads().length,0);
 r=await send({op:'presetApply',name:'赤道',revision:1,applyOpenTabs:false});assert.equal(r.status,'ok');assert.equal(h.local.timezoneConfig.mode,'manual');assert.equal(h.local.manualLocationConfig.enabled,true);assert.equal(h.local.languageConfig.enabled,false);
 assert.equal((await h.run('getEnvironmentProfile("example.com")')).location.latitude<0.001,true);
 assert.equal((await send({op:'presetDelete',name:'赤道',revision:1})).status,'error');
 r=await send({op:'autoLocation',revision:2});assert.equal(r.status,'ok');assert.equal(h.local.manualLocationConfig.enabled,false);assert.equal(h.local.timezoneConfig.mode,'auto');
});
test('production settings UI saves through background and protects unsaved draft from storage changes',async()=>{
 const h=harness();const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();
 const e=id=>u.elements.get(id);e('language').value='zh-CN';e('languages').value='zh-CN,zh';e('accept-language').value='zh-CN,zh;q=0.9';await e('language').fire('input');
 h.local.configRevision=1;await u.change({configRevision:{newValue:1}});assert.equal(e('language').value,'zh-CN');assert.equal(e('external-change').hidden,false);
 await e('save-environment').fire('click');assert.equal(h.local.languageConfig,undefined,'stale draft must not overwrite');
 await e('reload-config').fire('click');assert.equal(e('language').value,'en-US');
 e('language-enabled').checked=true;e('language').value='ja-JP';e('languages').value='ja-JP,ja';e('accept-language').value='ja-JP,ja;q=0.9';await e('language').fire('input');await e('save-environment').fire('click');assert.equal(h.local.languageConfig.language,'ja-JP');assert.equal(h.local.configRevision,2);assert.equal(h.reloads().length,0);
});
test('geo fetch timeout, provider fallback and superseded forced join are bounded',async()=>{
 const h=harness();h.run('fetch=()=>new Promise(()=>{})');await assert.rejects(h.run('fetchGeoLocation("https://ipwho.is/",5)'),/TIMEOUT/);
 h.run('globalThis.urls=[];fetch=async u=>{urls.push(u);if(urls.length===1)throw Error("fail");return {ok:true,json:async()=>({latitude:1,longitude:2,timezone:"UTC"})}}');
 assert.equal((await h.run('updateGeolocation(true)')).ok,true);assert.equal(h.local.geoStatus.source,'ipapi.co');assert.equal(h.run('urls.length'),2);
 h.run('globalThis.release=null;fetch=()=>new Promise(r=>release=()=>r({ok:true,json:async()=>({latitude:3,longitude:4,timezone:"UTC"})}))');const a=h.run('updateGeolocation(true)');await h.settle();h.run('geoGeneration++');h.run('fetch=async()=>({ok:true,json:async()=>({latitude:5,longitude:6,timezone:"UTC"})})');const b=h.run('updateGeolocation(true)');h.run('release()');assert.equal((await a).error,'SUPERSEDED');assert.equal((await b).location.latitude,5);
});
test('excluded or disabled fallback cannot reinject and header rules honor excluded domains',async()=>{
 const h=harness();let injected=0;h.chrome.scripting.executeScript=async()=>{injected++;};h.local.lastLocation={latitude:0,longitude:0,timezone:'UTC'};h.local.excludedDomains=['example.com'];
 assert.equal(await h.run('injectFallbackSpoof(1,"https://example.com/a")'),false);assert.equal(injected,0);
 let rule;h.chrome.declarativeNetRequest.updateDynamicRules=(o,cb)=>{if(o.addRules)rule=o.addRules[0];cb();};await h.run('applyLanguageHeaderRules({...DEFAULT_LANGUAGE_CONFIG,enabled:true},true,{mode:"all",excludedDomains:["example.com"]})');assert.ok(rule.condition.excludedRequestDomains.includes('example.com'));
});
test('explicit apply also refreshes excluded JS fallback pages, save alone does not',async()=>{
 const h=harness();h.run('fallbackSpoofTabs.set(1,"https://example.com/a")');h.local.excludedDomains=['example.com'];h.local.configRevision=1;h.local.pendingApplication={revision:1};
 await h.run('applyPendingConfiguration(1)');assert.equal(h.reloads().length,1);
});
test('refreshing IP summary cannot silently rebase an externally stale settings draft',async()=>{
 const h=harness();const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('language').value='zh-CN';await e('language').fire('input');h.local.configRevision=1;await u.change({configRevision:{newValue:1}});await e('refresh-geo').fire('click');assert.equal(u.run('uiState.revision'),0);assert.equal(e('external-change').hidden,false);
});
test('excluded CDP page saved without reload retains a URL-bound native application intent',async()=>{
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');const c=(await h.run('readConfiguration()')).config;c.excludedDomains=['example.com'];c.siteScopeConfig.excludedDomains=['example.com'];h.run('globalThis.c='+JSON.stringify(c));await h.run('commitConfiguration(c,0,{})');assert.equal(h.reloads().length,0);assert.equal(h.attached.has(1),false);await h.run('applyPendingConfiguration(1)');assert.equal(h.reloads().length,1);
});
test('production popup quick actions, settings navigation and MAIN selfcheck traverse background',async()=>{
 const h=harness();const {uiHarness}=require('./ui-harness.cjs');let requested;h.chrome.tabs.create=async o=>{requested=o;};h.chrome.runtime.getURL=p=>'chrome-extension://test/'+p;
 h.chrome.scripting.executeScript=async s=>[{frameId:0,result:{url:'https://example.com/a',timezone:'UTC',language:'en-US',languages:['en-US'],geolocation:{status:s.args[0]?'denied':'not-tested'}}}];
 const u=uiHarness(h,'popup');await u.start();const e=id=>u.elements.get(id);await e('self-check').fire('click');assert.ok(e('check-result').textContent.includes('实测'));assert.ok(e('check-result').textContent.includes('未检测'));await e('geo-check').fire('click');assert.ok(e('check-result').textContent.includes('授权被拒绝'));assert.ok(e('save-apply-environment'),'full settings available in same sidebar');let panelBehavior;h.chrome.sidePanel={setPanelBehavior:async o=>panelBehavior=o};await h.run('initializeSidePanel()');assert.equal(panelBehavior.openPanelOnActionClick,true);assert.equal(requested,undefined,'no independent settings tab');await e('exclude').fire('click');assert.equal(h.local.excludedDomains,undefined);await e('save-exclusions').fire('click');assert.deepEqual(h.local.excludedDomains,['example.com']);
 await e('read-diagnostics').fire('click');assert.ok(e('diagnostic-report').value.includes('events'));await e('copy-diagnostics').fire('click');await e('clear-diagnostics').fire('click');assert.equal(JSON.parse(e('diagnostic-report').value).events.length,0);
});
test('production settings preset CRUD and network/import confirmations use real mutation path',async()=>{
 const h=harness();const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 e('preset-name').value='零点';e('preset-lat').value='0';e('preset-lng').value='0';e('preset-timezone').value='UTC';await e('preset-save').fire('click');assert.equal(h.local.locationPresets.length,1);assert.equal(h.local.manualLocationConfig.enabled,false);
 e('preset-editor').value='零点';e('preset-name').value='新零点';await e('preset-save').fire('click');assert.equal(h.local.locationPresets[0].name,'新零点');e('preset-editor').value='新零点';await e('preset-delete').fire('click');assert.equal(h.local.locationPresets.length,0);
 let policies=0;h.chrome.privacy.network.webRTCIPHandlingPolicy.set=(v,cb)=>{policies++;h.chrome.privacy.network.webRTCIPHandlingPolicy.accept(v,cb);};e('webrtc-mode').value='compatible';await e('save-webrtc').fire('click');assert.equal(policies,0);e('webrtc-confirm').checked=true;await e('save-webrtc').fire('click');assert.equal(policies,1);
 const doc=await h.run('exportConfiguration()');doc.config.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Tokyo'};doc.config.webRtcConfig.globalMode='off';e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');const old=h.local.configRevision;await e('preview-import').fire('click');assert.equal(h.local.configRevision,old);assert.equal(e('confirm-import').disabled,false);await e('confirm-import').fire('click');assert.equal(h.local.timezoneConfig.timezone,'Asia/Tokyo');assert.equal(h.local.webRtcConfig.globalMode,'compatible');assert.equal(e('confirm-import').disabled,true);assert.equal(h.reloads().length,0);
});
test('self-contained production probe has no automatic permission request and bounds explicit denial/timeout',async()=>{
 const h=harness();let requests=0;const vm=require('node:vm');const probe=h.run('selfCheckMainWorld.toString()');const ctx=vm.createContext({location:{href:'https://example.com/a'},navigator:{language:'zh-CN',languages:['zh-CN'],geolocation:{getCurrentPosition:(ok,fail,options)=>{requests++;assert.ok(options.timeout);fail({code:1});}}},setTimeout,clearTimeout});
 const f=vm.runInContext('('+probe+')',ctx);assert.equal((await f(false)).language,'zh-CN');assert.equal(requests,0);assert.equal((await f(true,5)).geolocation.status,'denied');ctx.navigator.geolocation.getCurrentPosition=()=>{};assert.equal((await f(true,1)).geolocation.status,'timeout');
});
test('strict schema invalid documents never partially write; parallel commits cannot lose updates',async()=>{
 const h=harness();const doc=await h.run('exportConfiguration()');h.run('globalThis.doc='+JSON.stringify(doc));for(const expression of ['doc.config.proxyConfig={enabled:true}','doc.config.webRtcConfig.globalMode=true','doc.config.locationPresets=[{name:"bad",latitude:0,longitude:181,timezone:"UTC"}]','doc.config.languageConfig.language="bad_@"','doc.config.excludedDomains=["bad..com"]','doc.config.timezoneConfig.enabled=1']){h.run('doc='+JSON.stringify(doc));h.run(expression);assert.throws(()=>h.run('commitConfiguration(doc.config,0,{webRtcConfirmed:true})'));assert.equal(h.local.configRevision,undefined);}
 h.run('doc='+JSON.stringify(doc));h.run('doc.config.timezoneConfig={nativeEnhancement:true,enabled:true,mode:"manual",timezone:"UTC"}');const a=h.run('commitConfiguration(doc.config,0,{})');const b=h.run('commitConfiguration(doc.config,0,{})');const outcomes=await Promise.allSettled([a,b]);assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(h.local.configRevision,1);
 const exported=await h.run('exportConfiguration()');h.run('globalThis.ex='+JSON.stringify(exported));const before=JSON.stringify(h.local);await h.run('commitConfiguration(ex.config,1,{webRtcConfirmed:true})');assert.equal(JSON.stringify(h.local),before);
});
test('map parent UI rejects foreign window and invalid payload and allows genuine zero draft',async()=>{
 const h=harness();const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);const listener=u.win.listeners.message[0];const old=e('manual-lat').value;listener({source:{},data:{type:'mapPick',latitude:10,longitude:20}});assert.equal(e('manual-lat').value,old);listener({source:e('map-frame').contentWindow,data:{type:'mapPick',latitude:91,longitude:0}});assert.equal(e('manual-lat').value,old);listener({source:e('map-frame').contentWindow,data:{type:'mapPick',latitude:0,longitude:0}});assert.equal(e('manual-lat').value,'0');assert.equal(h.local.manualLocationConfig,undefined);
});
test('restoring automatic mode uses last real IP location, not a previously checked manual preset',async()=>{
 const h=harness();h.run('fetch=async()=>({ok:true,json:async()=>({latitude:12,longitude:34,timezone:"Asia/Tokyo"})})');await h.run('updateGeolocation(true)');const c=(await h.run('readConfiguration()')).config;c.manualLocationConfig={enabled:true,latitude:0,longitude:0};c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.run('globalThis.c='+JSON.stringify(c));await h.run('commitConfiguration(c,0,{})');await h.run('updateGeolocation(true)');await h.run('handleV2({op:"autoLocation",revision:1})');const p=await h.run('getEnvironmentProfile("example.com")');assert.ok(Math.abs(p.location.latitude-12)<0.001);assert.equal(p.timezone,'Asia/Tokyo');
});
test('network API refusal leaves a visible saved-but-not-applied state instead of success',async()=>{
 const h=harness();h.chrome.privacy.network.webRTCIPHandlingPolicy.set=(o,cb)=>{h.chrome.runtime.lastError={message:'policy denied'};cb();h.chrome.runtime.lastError=null;};const c=(await h.run('readConfiguration()')).config;c.webRtcConfig.globalMode='compatible';h.run('globalThis.c='+JSON.stringify(c));await assert.rejects(h.run('commitConfiguration(c,0,{webRtcConfirmed:true})'),/全局应用失败/);assert.equal(h.local.webRtcApplication.state,'error');assert.equal(h.local.configRevision,1);
});
test('a forced request joining the tail of a cached check still reaches the network',async()=>{
 const h=harness();h.local.geoStatus={lastCheckedAt:new Date().toISOString()};h.run('globalThis.requests=0;globalThis.late=null;const originalParse=Date.parse;Date.parse=(v)=>{Date.parse=originalParse;late=Promise.resolve().then(()=>updateGeolocation(true));return originalParse(v);};fetch=async()=>{requests++;return {ok:true,json:async()=>({latitude:0,longitude:0,timezone:"UTC"})}}');await h.run('updateGeolocation()');await h.run('late');assert.equal(h.run('requests'),1);
});
test('save-only configuration does not defer a surprise automatic reload until next activation',async()=>{
 const h=harness();const c=(await h.run('readConfiguration()')).config;c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.run('globalThis.c='+JSON.stringify(c));await h.run('commitConfiguration(c,0,{applyOpenTabs:false})');assert.equal(h.reloads().length,0);h.events.activated({tabId:1});await h.settle();assert.equal(h.reloads().length,0);await h.run('applyPendingConfiguration(1)');assert.equal(h.reloads().length,1);
});
test('saving a preset does not cancel unrelated geo or navigation generations',async()=>{
 const h=harness();const before=h.run('[geoGeneration,reloadGeneration]');await h.run('handleV2({op:"presetSave",revision:0,preset:{name:"test",latitude:0,longitude:0,timezone:"UTC"}})');assert.deepEqual(Array.from(h.run('[geoGeneration,reloadGeneration]')),Array.from(before));
});
test('retired proxy payload including empty bypass is stripped from legacy imports',async()=>{
 const h=harness();const doc=await h.run('exportConfiguration()');doc.schemaVersion=2;delete doc.config.timezoneConfig.nativeEnhancement;delete doc.config.workerConfig;doc.config.proxyConfig={enabled:true,scheme:'http',host:'legacy.example',port:8080,bypassList:[]};h.run('globalThis.doc='+JSON.stringify(doc));const preview=await h.run('previewConfigurationImport(JSON.stringify(doc))');h.run('globalThis.c='+JSON.stringify(preview.config));await h.run('commitConfiguration(c,0,{webRtcConfirmed:true})');assert.equal('proxyConfig' in (await h.run('exportConfiguration()')).config,false);assert.equal(h.local.proxyConfig,undefined);
});
test('editing imported JSON clears stale network and open-page consent',async()=>{
 const h=harness();const {uiHarness}=require('./ui-harness.cjs');const u=uiHarness(h);await u.start();u.elements.get('import-webrtc').checked=true;u.elements.get('import-open-tabs').checked=true;await u.elements.get('import-text').fire('input');assert.equal(u.elements.get('import-webrtc').checked,false);assert.equal(u.elements.get('import-open-tabs').checked,false);
});
test('automatic geo synchronization honors save-only URL-bound application policy',async()=>{
 const h=harness();const c=(await h.run('readConfiguration()')).config;c.manualLocationConfig={enabled:true,latitude:0,longitude:0};c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.run('globalThis.c='+JSON.stringify(c));await h.run('commitConfiguration(c,0,{applyOpenTabs:false})');await h.run('updateGeolocation(false)');assert.equal(h.reloads().length,0);await h.run('applyPendingConfiguration(1)');assert.equal(h.reloads().length,1);
});
test('zero coordinates valid, missing/blank coordinates never become zero',()=>{
 const h=harness();for(const x of [null,'', ' ',undefined]){assert.equal(h.run(`normalizeManualLocationConfig({enabled:true,latitude:${JSON.stringify(x)},longitude:0}).enabled`),false);}
 assert.equal(h.run('normalizeManualLocationConfig({enabled:true,latitude:0,longitude:0}).enabled'),true);
 assert.equal(h.run('parseGeoApiResponse({latitude:0,longitude:0,timezone:"UTC"}).latitude'),0);
 assert.equal(h.run('parseGeoApiResponse({latitude:91,longitude:0})'),null);
 assert.equal(h.run('resolveTimezone({timezoneOffset:null},{enabled:true,mode:"auto"}).timezoneOffset'),null);
});
