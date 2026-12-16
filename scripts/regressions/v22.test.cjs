const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {harness}=require('./background.test.cjs');
const {uiHarness}=require('./ui-harness.cjs');
test('2.2 independent domain drafts save undo and parent exclusion safety traverse production UI',async()=>{
 const h=harness();const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 assert.ok(e('save-scope'));assert.ok(e('save-exclusions'));
 e('scope-mode').value='custom';await e('scope-mode').fire('change');await e('scope-add-current').fire('click');assert.equal(e('scope-domains').value,'example.com');await e('scope-add-current').fire('click');assert.match(e('notice').textContent,/重复/);
 await e('exclude').fire('click');assert.equal(e('excluded-domains').value,'example.com');assert.equal(h.local.excludedDomains,undefined);
 await e('save-scope').fire('click');assert.deepEqual(h.local.siteScopeConfig.domains,['example.com']);assert.deepEqual(h.local.excludedDomains,[]);assert.equal(e('excluded-domains').value,'example.com');assert.equal(u.run('uiState.revision'),1);
 await e('save-exclusions').fire('click');assert.deepEqual(h.local.excludedDomains,['example.com']);assert.equal(h.local.configRevision,2);
 e('scope-domains').value='other.example';await e('scope-domains').fire('input');e('excluded-domains').value='unsaved.example';await e('excluded-domains').fire('input');await e('undo-scope').fire('click');assert.equal(e('scope-domains').value,'example.com');assert.equal(e('excluded-domains').value,'unsaved.example');await e('undo-exclusions').fire('click');
 h.tabs.get(1).url='https://child.example.com/path';await u.uiEvents.onUpdated(1,{url:h.tabs.get(1).url});await h.settle();await e('exclude').fire('click');assert.equal(e('excluded-domains').value,'example.com');assert.match(e('notice').textContent,/父域.*example.com/);
 e('scope-domains').value='draft.example';await e('scope-domains').fire('input');h.local.configRevision=3;await u.change({configRevision:{newValue:3}});await e('save-scope').fire('click');assert.match(e('notice').textContent,/冲突/);assert.deepEqual(h.local.siteScopeConfig.domains,['example.com']);
});
test('2.2 WebRTC failure and same-value retry are global-only; each editor undo is independent',async()=>{
 const h=harness();delete h.chrome.proxy;const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 for(const section of ['environment','webrtc','presets','transfer'])assert.ok(e('undo-'+section));
 e('webrtc-mode').value='compatible';await e('webrtc-mode').fire('change');e('webrtc-confirm').checked=true;
 h.chrome.privacy.network.webRTCIPHandlingPolicy.set=(o,cb)=>{h.chrome.runtime.lastError={message:'denied'};cb();h.chrome.runtime.lastError=null;};await e('save-webrtc').fire('click');assert.equal(h.local.configRevision,1);assert.match(e('state-webrtc').textContent,/失败/);assert.equal(u.run('uiState.revision'),1);
 e('language').value='keep-draft';await e('language').fire('input');let writes=0;h.chrome.privacy.network.webRTCIPHandlingPolicy.set=(o,cb)=>{writes++;h.chrome.privacy.network.webRTCIPHandlingPolicy.accept(o,cb);};e('webrtc-confirm').checked=true;await e('save-webrtc').fire('click');assert.equal(writes,1);assert.equal(h.reloads().length,0);assert.equal(h.local.webRtcApplication.state,'applied');assert.equal(e('language').value,'keep-draft');assert.equal(u.run("dirty.has('webrtc')"),false);
 e('webrtc-mode').value='off';await e('webrtc-mode').fire('change');await e('undo-webrtc').fire('click');assert.equal(e('webrtc-mode').value,'compatible');assert.equal(e('language').value,'keep-draft');await e('undo-environment').fire('click');assert.equal(e('language').value,'en-US');
 e('preset-name').value='new draft';await e('preset-name').fire('input');await e('undo-presets').fire('click');assert.equal(e('preset-name').value,'');
 e('import-text').value='draft';await e('import-text').fire('input');await e('undo-transfer').fire('click');assert.equal(e('import-text').value,'');assert.equal(e('confirm-import').disabled,true);
});
test('2.2 unified environment has evidence-bound colors and invalidates on edits and same-URL navigation',async()=>{
 const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.local.languageConfig={enabled:true,language:'en-US',languages:['en-US'],acceptLanguage:'en-US'};h.attached.add(1);h.run('attachedTabIds.add(1)');let probes=0,geo=0;
 h.chrome.scripting.executeScript=async s=>{probes++;if(s.args?.[0])geo++;return [{result:{url:h.tabs.get(1).url,timezone:'UTC',language:'en-US',languages:['en-US'],geolocation:{status:s.args?.[0]?'denied':'not-tested'}}}];};
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);assert.ok(e('actual-timezone'));assert.equal(probes,0);assert.match(e('actual-timezone').textContent,/未检测/);assert.equal(e('actual-timezone').className,'state-neutral');assert.match(e('environment-state').textContent,/已连接/);
 await e('self-check').fire('click');assert.equal(e('actual-timezone').className,'state-success');assert.equal(e('actual-location').className,'state-neutral');assert.equal(geo,0);assert.match(e('check-meta').textContent,/https:\/\/example.com\/a/);
 e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');assert.equal(e('actual-timezone').className,'state-neutral');assert.match(e('actual-timezone').textContent,/过时|未检测/);await e('undo-environment').fire('click');await e('self-check').fire('click');assert.equal(e('actual-timezone').className,'state-success');
 u.uiEvents.onUpdated(1,{status:'loading'});assert.equal(e('actual-timezone').className,'state-neutral');await h.settle();await e('geo-check').fire('click');assert.equal(e('actual-location').className,'state-error');assert.match(e('actual-location').textContent,/拒绝/);
 h.attached.clear();h.run('attachedTabIds.clear();fallbackSpoofTabs.set(1,"https://example.com/a")');await u.run('status()');assert.equal(e('environment-state').className,'state-error');assert.match(e('environment-state').textContent,/连接不完整.*网页脚本/);
 h.tabs.get(1).url='http://127.0.0.1/a';u.uiEvents.onUpdated(1,{url:h.tabs.get(1).url});await h.settle();assert.equal(e('scope-add-current').disabled,true);assert.equal(e('exclusions-add-current').disabled,true);assert.match(e('scope-reason').textContent,/内网|局域网/);
});
test('2.2 partial attachment, per-section validation, and absent privacy never claim success',async()=>{
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1);setDebuggerState(1,"attached","timezone denied",["timezone denied"])');const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);assert.equal(e('environment-state').className,'state-error');assert.match(e('connection-details').textContent,/timezone denied/);
 e('scope-domains').value='https://bad.example/path';await e('scope-domains').fire('input');await e('save-scope').fire('click');assert.match(e('state-scope').textContent,/失败/);await e('undo-scope').fire('click');assert.doesNotMatch(e('state-scope').textContent,/失败/);
 delete h.chrome.privacy;e('webrtc-mode').value='off';await e('webrtc-mode').fire('change');e('webrtc-confirm').checked=true;await e('save-webrtc').fire('click');assert.equal(h.local.webRtcApplication.state,'error');
});
test('2.2 in-flight observation cannot revive green after an edit or target removal',async()=>{
 const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);let release;
 h.chrome.scripting.executeScript=()=>new Promise(r=>release=()=>r([{result:{url:'https://example.com/a',timezone:'UTC',language:'en-US',languages:['en-US'],geolocation:{status:'not-tested'}}}]));const flight=e('self-check').fire('click');await h.settle();e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');release();await flight;assert.equal(e('actual-timezone').className,'state-neutral');
 await e('undo-environment').fire('click');const second=e('self-check').fire('click');await h.settle();release();await second;assert.equal(e('actual-timezone').className,'state-success');u.uiEvents.onRemoved(1);assert.equal(e('actual-timezone').className,'state-neutral');await h.settle();
});
test('2.2 review real debugger detach broadcasts invalidate same-page evidence without automatic probes',async()=>{
 const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};
 await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');let probes=0;
 h.chrome.scripting.executeScript=async()=>{probes++;return [{result:{url:h.tabs.get(1).url,timezone:'UTC',language:'en-US',languages:['en-US'],geolocation:{status:'not-tested'}}}];};
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);await e('self-check').fire('click');assert.equal(e('actual-timezone').className,'state-success');
 const messages=[],send=h.chrome.runtime.sendMessage;h.chrome.runtime.sendMessage=(m,...args)=>{messages.push(m);return send(m,...args);};
 const uiSend=u.ctx.chrome.runtime.sendMessage;let staleStatus;
 u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='status'&&!staleStatus){uiSend(m,r=>{staleStatus=()=>cb(r);});}else uiSend(m,cb);};
 const statusFlight=u.run('status()');await h.settle();assert.equal(typeof staleStatus,'function');
 h.attached.delete(1);h.events.detach({tabId:1},'canceled_by_user');await h.settle();staleStatus();await statusFlight;
 assert.equal(h.run('debuggerStateByTab.get(1).status'),'blocked');assert.equal(e('actual-timezone').className,'state-neutral');assert.equal(e('environment-state').className,'state-error');assert.equal(probes,1);assert.ok(messages.length);assert.deepEqual(Object.keys(messages.at(-1)).sort(),['action','tabId']);
 const count=messages.length;await u.run('status()');await h.settle();assert.equal(messages.length,count,'status does not feed back');
 await h.run('setTabBlocked(1,false);ensureDebuggerAttached(1,{force:true,reloadOnAttach:false})');await h.settle();assert.match(e('environment-state').textContent,/已连接/);assert.equal(e('actual-timezone').className,'state-neutral');
 await e('self-check').fire('click');assert.equal(e('actual-timezone').className,'state-success');h.events.detach({tabId:2},'canceled_by_user');await h.settle();assert.equal(e('actual-timezone').className,'state-success','other tab retains this evidence');
 h.run('setDebuggerState(1,"error","protocol denied")');await h.settle();assert.equal(e('actual-timezone').className,'state-neutral');assert.equal(e('environment-state').className,'state-error');const n=messages.length;h.run('setDebuggerState(1,"error","protocol denied")');await h.settle();assert.equal(messages.length,n);
 e('enabled').checked=false;await e('enabled').fire('change');assert.match(e('environment-state').textContent,/未启用/);
});
test('2.2 review missing notification receiver never rejects debugger lifecycle',async()=>{
 for(const mode of ['callback','promise','throw']){const h=harness();let consumed=false;
 h.chrome.runtime.sendMessage=(m,cb)=>{if(mode==='promise')return Promise.reject(Error('No receiver'));if(mode==='throw')throw Error('context gone');Object.defineProperty(h.chrome.runtime,'lastError',{configurable:true,get(){consumed=true;return {message:'No receiver'};}});cb();};
 assert.doesNotThrow(()=>h.run('setDebuggerState(1,"blocked","user canceled")'));await h.settle();if(mode==='callback')assert.equal(consumed,true);
 }
});
test('2.2 legacy proxy allowance cannot admit unknown nested fields or weaken other schema checks',async()=>{
 const h=harness();const doc=await h.run('exportConfiguration()');doc.schemaVersion=2;delete doc.config.timezoneConfig.nativeEnhancement;delete doc.config.workerConfig;doc.config.proxyConfig={enabled:false,scheme:'http',host:'legacy.example',port:8080,bypassList:[],password:'dangerous'};h.run('globalThis.doc='+JSON.stringify(doc));await assert.rejects(h.run('previewConfigurationImport(JSON.stringify(doc))'),/未知/);
 delete doc.config.proxyConfig.password;doc.config.webRtcConfig.untrusted=true;h.run('doc='+JSON.stringify(doc));await assert.rejects(h.run('previewConfigurationImport(JSON.stringify(doc))'),/未知/);
});
test('2.2 all editor validation errors and pending writes are local and visible',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 e('manual-enabled').checked=true;e('manual-lat').value='';await e('save-environment').fire('click');assert.match(e('state-environment').textContent,/失败/);
 e('preset-name').value='draft';e('preset-lat').value='';await e('preset-save').fire('click');assert.match(e('state-presets').textContent,/失败/);
 e('import-text').value='not json';await e('preview-import').fire('click');assert.match(e('state-transfer').textContent,/失败/);
 e('scope-mode').value='custom';e('scope-domains').value='example.com';await e('scope-domains').fire('input');let finish;const original=u.ctx.chrome.runtime.sendMessage;u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='commit')finish=()=>original(m,cb);else original(m,cb);};const flight=e('save-scope').fire('click');await h.settle();assert.match(e('state-scope').textContent,/保存中/);finish();await flight;assert.match(e('state-scope').textContent,/已保存/);assert.match(e('state-presets').textContent,/失败/);
});
test('2.2 retirement removes advertised proxy UI and combined import failure stays honestly pending',async()=>{
 for(const locale of ['en','zh_CN']){const messages=JSON.parse(fs.readFileSync(path.join(__dirname,'../../src/_locales',locale,'messages.json')));assert.equal(Object.keys(messages).some(k=>/proxy/i.test(k)),false);assert.doesNotMatch(messages.extDescription.message,/proxy|代理/i);}
 const h=harness();const c=(await h.run('readConfiguration()')).config;c.webRtcConfig.globalMode='compatible';c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.run('globalThis.c='+JSON.stringify(c));h.chrome.privacy.network.webRTCIPHandlingPolicy.set=(o,cb)=>{h.chrome.runtime.lastError={message:'denied'};cb();h.chrome.runtime.lastError=null;};await assert.rejects(h.run('commitConfiguration(c,0,{webRtcConfirmed:true,applyOpenTabs:true})'),/失败/);assert.equal(h.local.pendingApplication.state,'error');assert.equal(h.local.configRevision,1);h.chrome.privacy.network.webRTCIPHandlingPolicy.set=h.chrome.privacy.network.webRTCIPHandlingPolicy.accept;await h.run('applyPendingConfiguration(1)');assert.equal(h.local.pendingApplication,null);assert.equal(h.local.webRtcApplication.state,'applied');
});
test('2.2 typing during a pending independent save preserves newer draft after acknowledgement',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('scope-mode').value='custom';e('scope-domains').value='first.example';await e('scope-domains').fire('input');let finish;const send=u.ctx.chrome.runtime.sendMessage;u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='commit')finish=()=>send(m,cb);else send(m,cb);};const flight=e('save-scope').fire('click');await h.settle();e('scope-domains').value='newer.example';await e('scope-domains').fire('input');finish();await flight;assert.deepEqual(h.local.siteScopeConfig.domains,['first.example']);assert.equal(e('scope-domains').value,'newer.example');assert.equal(u.run("dirty.has('scope')"),true);await e('undo-scope').fire('click');assert.equal(e('scope-domains').value,'first.example');
});
test('2.2 review queued save rejects genuine external revision during acknowledged snapshot',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('scope-mode').value='custom';e('scope-domains').value='scope.example';await e('scope-domains').fire('input');e('excluded-domains').value='draft.example';await e('excluded-domains').fire('input');
 const send=u.ctx.chrome.runtime.sendMessage;let release,held=false;u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='snapshot'&&!held){held=true;release=()=>send(m,cb);}else send(m,cb);};
 const a=e('save-scope').fire('click');await h.settle();const b=e('save-exclusions').fire('click');await h.settle();
 const external=await h.run('readConfiguration()');external.config.excludedDomains=['external.example'];external.config.siteScopeConfig.excludedDomains=['external.example'];h.run('globalThis.external='+JSON.stringify(external));await h.run('commitConfiguration(external.config,external.revision)');release();await Promise.all([a,b]);
 assert.equal(h.local.configRevision,2);assert.deepEqual(h.local.excludedDomains,['external.example']);assert.equal(e('excluded-domains').value,'draft.example');assert.match(e('state-exclusions').textContent,/冲突/);assert.equal(u.run('uiState.revision'),1);
});
for(const first of ['scope','exclusions'])test('2.2 review interleaved '+first+' snapshot cannot roll back another section',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 e('scope-mode').value='custom';e('scope-domains').value='scope.example';await e('scope-domains').fire('input');e('excluded-domains').value='excluded.example';await e('excluded-domains').fire('input');
 const send=u.ctx.chrome.runtime.sendMessage;let release,held=false;
 u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='snapshot'&&!held){held=true;release=()=>send(m,cb);}else send(m,cb);};
 const a=e('save-'+first).fire('click');await h.settle();assert.equal(typeof release,'function');
 const second=first==='scope'?'exclusions':'scope';const b=e('save-'+second).fire('click');await h.settle();
 e('scope-domains').value='newer.example';await e('scope-domains').fire('input');release();await Promise.all([a,b]);
 assert.equal(h.local.configRevision,2);assert.equal(h.local.siteScopeConfig.mode,'custom');assert.deepEqual(h.local.siteScopeConfig.domains,['scope.example']);assert.deepEqual(h.local.excludedDomains,['excluded.example']);assert.equal(e('scope-domains').value,'newer.example');assert.equal(u.run("dirty.has('scope')"),true);
});
test('2.2 exclusion-first saves preserve hidden-scope draft and removable manual lists',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);
 e('scope-mode').value='custom';e('scope-new').value='scope.example';await e('scope-add').fire('click');e('exclusions-new').value='excluded.example';await e('exclusions-add').fire('click');await e('save-exclusions').fire('click');assert.deepEqual(h.local.excludedDomains,['excluded.example']);assert.deepEqual(h.local.siteScopeConfig.domains,[]);assert.equal(e('scope-domains').value,'scope.example');
 await e('scope-list').children[0].children[1].fire('click');assert.equal(e('scope-domains').value,'');assert.deepEqual(h.local.siteScopeConfig.domains,[]);await e('save-scope').fire('click');assert.deepEqual(h.local.excludedDomains,['excluded.example']);assert.equal(h.local.siteScopeConfig.mode,'custom');
});
test('2.2 actual mismatches are red while disabled, excluded, and unmatched are neutral with reasons',async()=>{
 for(const scenario of ['mismatch','disabled','excluded','unmatched']){
  const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'UTC'};h.local.languageConfig={enabled:true,language:'en-US',languages:['en-US'],acceptLanguage:'en-US'};
  if(scenario==='disabled')h.local.extensionEnabled=false;
  if(scenario==='excluded')h.local.excludedDomains=['example.com'];
  if(scenario==='unmatched')h.local.siteScopeConfig={mode:'custom',domains:['other.example'],excludedDomains:[]};
  h.chrome.scripting.executeScript=async()=>[{result:{url:'https://example.com/a',timezone:'Asia/Tokyo',language:'ja-JP',languages:['ja-JP'],geolocation:{status:'not-tested'}}}];const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);await e('self-check').fire('click');assert.equal(e('actual-timezone').className,scenario==='mismatch'?'state-error':'state-neutral');assert.equal(e('actual-language').className,scenario==='mismatch'?'state-error':'state-neutral');
  if(scenario==='excluded')assert.match(e('effect-reason').textContent,/example.com/);if(scenario==='disabled')assert.match(e('effect-reason').textContent,/总开关关闭/);if(scenario==='unmatched')assert.match(e('environment-state').textContent,/不在使用范围内/);
 }
});
test('2.2 legacy import preview visibly strips proxy while WebRTC retains independent consent',async()=>{
 for(const consent of [false,true]){
  const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id),doc=await h.run('exportConfiguration()');doc.schemaVersion=2;delete doc.config.timezoneConfig.nativeEnhancement;delete doc.config.workerConfig;doc.config.proxyConfig={enabled:true,scheme:'http',host:'must-not-persist.example',port:8080,bypassList:[]};doc.config.webRtcConfig.globalMode='compatible';e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');await e('preview-import').fire('click');assert.match(e('import-preview').textContent,/浏览器代理已退役/);assert.doesNotMatch(e('import-preview').textContent,/must-not-persist/);e('import-webrtc').checked=consent;await e('confirm-import').fire('click');assert.equal(h.local.proxyConfig,undefined);assert.equal((await h.run('readConfiguration()')).config.webRtcConfig.globalMode,consent?'compatible':'strict');
 }
});
test('2.2 retires proxy permission, runtime and portable state; strict legacy migration',async()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../../src/manifest.json')));assert.equal(manifest.permissions.includes('proxy'),false);assert.ok(manifest.permissions.includes('privacy'));
 const h=harness();delete h.chrome.proxy;h.local.proxyConfig={enabled:true,scheme:'http',host:'old.example',port:8080,bypassList:[]};await h.run('initializeExtension()');
 const doc=await h.run('exportConfiguration()');assert.equal(doc.schemaVersion,5);assert.equal('proxyConfig' in doc.config,false);
 const legacy={...doc,schemaVersion:2,config:{...doc.config,proxyConfig:h.local.proxyConfig}};delete legacy.config.workerConfig;delete legacy.config.timezoneConfig.nativeEnhancement;h.run('globalThis.legacy='+JSON.stringify(legacy));const p=await h.run('previewConfigurationImport(JSON.stringify(legacy))');assert.equal('proxyConfig' in p.config,false);assert.match(p.warnings.join(' '),/浏览器代理已退役/);
 legacy.config.dangerous={};h.run('legacy='+JSON.stringify(legacy));await assert.rejects(h.run('previewConfigurationImport(JSON.stringify(legacy))'),/未知/);
 for(const name of ['background.js','service.js'])assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../../src',name),'utf8'),/chrome\.proxy|getProxyConfig|setProxyConfig|DEFAULT_PROXY_CONFIG/);
});
