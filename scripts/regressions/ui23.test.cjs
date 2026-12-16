const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const {uiHarness}=require('./ui-harness.cjs');
async function setup(){const h=harness();h.local.extensionEnabled=false;const u=uiHarness(h);await u.start();return {h,u,e:id=>u.elements.get(id)};}
test('F clearing diagnostic events invalidates earlier production read completion',async()=>{
 const {h,u,e}=await setup();await h.run('recordDiagnostic("config","SAVED")');const release=delay(u,'diagnostics');const flight=e('read-diagnostics').fire('click');await h.settle();await e('clear-diagnostics').fire('click');release();await flight;
 assert.equal(h.session.diagnostics.length,0);assert.equal(JSON.parse(e('diagnostic-report').value).events.length,0);
});
test('N1 selected-section three-way resolution preserves external changes and other draft baseline',async()=>{
 const {h,u,e}=await setup();e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');e('excluded-domains').value='mine.example';await e('excluded-domains').fire('input');
 const c=JSON.parse(JSON.stringify(u.run('uiState.config')));c.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Europe/Paris'};c.excludedDomains=['external.example'];c.siteScopeConfig.excludedDomains=c.excludedDomains;await h.run(`commitConfiguration(${JSON.stringify(c)},0)`);await u.change({configRevision:{newValue:1}});
 assert.ok(e('conflict-section'),'reachable selected-section control');e('conflict-section').value='environment';await e('read-conflicts').fire('click');assert.match(e('conflict-summary').textContent,/开始编辑时.*0.*最新.*1/);
 await e('conflict-keep').fire('click');assert.equal(e('timezone').value,'Asia/Tokyo');assert.equal(e('excluded-domains').value,'mine.example');assert.equal(u.run('sectionBaselines.exclusions.revision'),0);
 await e('save-environment').fire('click');assert.equal(h.local.timezoneConfig.timezone,'Asia/Tokyo');assert.deepEqual(h.local.excludedDomains,['external.example']);
 await e('save-exclusions').fire('click');assert.deepEqual(h.local.excludedDomains,['external.example']);assert.match(e('notice').textContent,/冲突/);
 e('conflict-section').value='exclusions';await e('read-conflicts').fire('click');await e('conflict-adopt').fire('click');assert.equal(e('excluded-domains').value,'external.example');assert.equal(u.run('dirty.has("exclusions")'),false);
});
test('N2 effective import preview follows WebRTC consent with per-field and array changes',async()=>{
 const {h,u,e}=await setup();const doc=await h.run('exportConfiguration()');doc.config.webRtcConfig.globalMode=doc.config.webRtcConfig.globalMode==='off'?'strict':'off';doc.config.excludedDomains=['new.example'];doc.config.siteScopeConfig.excludedDomains=['new.example'];doc.config.locationPresets=[{name:'<img src=x>',latitude:1,longitude:2,timezone:'UTC'}];
 e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');await e('preview-import').fire('click');
 assert.ok(e('import-diff'),'field diff present');assert.match(e('import-effect').textContent,/WebRTC.*保留/);assert.equal(u.run('effectiveImportConfig().webRtcConfig.globalMode'),u.run('uiState.config.webRtcConfig.globalMode'));
 const all=el=>[el.textContent,...el.children.map(all)].join(' ');assert.match(all(e('import-diff')),/新增.*new.example/);assert.match(all(e('import-diff')),/locationPresets\[<img src=x>\].timezone/);
 e('import-webrtc').checked=true;await e('import-webrtc').fire('change');assert.equal(u.run('effectiveImportConfig().webRtcConfig.globalMode'),doc.config.webRtcConfig.globalMode);assert.match(e('import-effect').textContent,/立即.*全局/);
 assert.ok(e('import-preview').textContent.includes(JSON.stringify(doc.config,null,2)),'full original JSON retained');await e('confirm-import').fire('click');assert.equal(h.local.webRtcConfig.globalMode,doc.config.webRtcConfig.globalMode);
});
test('N4 manual WebRTC reads native control through production service without writing policy',async()=>{
 const {h,u,e}=await setup();let writes=0;h.chrome.privacy.network.webRTCIPHandlingPolicy.get=(d,cb)=>{const r={value:'default_public_interface_only',levelOfControl:'controlled_by_other_extensions'};if(cb)cb(r);return Promise.resolve(r);};h.chrome.privacy.network.webRTCIPHandlingPolicy.set=()=>{writes++;};
 assert.ok(e('read-webrtc-control'),'manual read control exists');await e('read-webrtc-control').fire('click');assert.match(e('webrtc-control').textContent,/default_public_interface_only/);assert.match(e('webrtc-control').textContent,/其他扩展/);assert.match(e('webrtc-control').textContent,/检查时间/);assert.equal(writes,0);
});
test('N5 exclusion and timezone aliases use one applicability and comparison explanation in summary/details',async()=>{
 const h=harness();h.local.timezoneConfig={nativeEnhancement:true,enabled:true,mode:'manual',timezone:'Asia/Kolkata'};h.local.excludedDomains=['example.com'];h.chrome.scripting.executeScript=async()=>[{result:{url:'https://example.com/a',timezone:'UTC',language:'en-US',languages:['en-US'],geolocation:{status:'not-tested'}}}];const u=uiHarness(h);await u.start();await u.elements.get('self-check').fire('click');
 assert.match(u.elements.get('actual-timezone').textContent,/此项不适用，只显示网页读数/);assert.match(u.elements.get('check-result').textContent,/此项不适用，只显示网页读数/);assert.doesNotMatch(u.elements.get('check-result').textContent,/不一致/);
 h.local.excludedDomains=[];h.chrome.scripting.executeScript=async()=>[{result:{url:'https://example.com/a',timezone:'Asia/Calcutta',language:'en-US',languages:['en-US'],geolocation:{status:'not-tested'}}}];await u.elements.get('self-check').fire('click');
 assert.match(u.elements.get('actual-timezone').textContent,/一致/);assert.match(u.elements.get('check-result').textContent,/别名/);assert.match(u.elements.get('check-result').textContent,/0.001.*微偏移/s);
});
test('N3 all-window production application report provides exact-target retry and stale navigation guard',async()=>{
 const h=harness();h.tabs.get(1).windowId=10;h.tabs.set(2,{id:2,windowId:20,url:'https://other.example/b',status:'complete'});const attach=h.chrome.debugger.attach;h.chrome.debugger.attach=(...args)=>{if(args[0].tabId!==2)return attach(...args);h.chrome.runtime.lastError={message:'Another debugger is already attached'};args.at(-1)();h.chrome.runtime.lastError=null;};
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');await e('save-apply-environment').fire('click');
 assert.ok(e('read-application-report'),'manual report entry');await e('read-application-report').fire('click');assert.equal(e('application-rows').children.length,2);const all=el=>[el.textContent,...el.children.map(all)].join(' ');assert.match(all(e('application-rows')),/other.example/);assert.match(e('application-meta').textContent,/不是网站实测/);
 const buttons=el=>[...(el.tagName==='BUTTON'?[el]:[]),...el.children.flatMap(buttons)];const retry=buttons(e('application-rows')).find(b=>!b.disabled);assert.ok(retry,'failed page retry reachable');h.chrome.debugger.attach=attach;const before=h.reloads().length;await retry.fire('click');assert.equal(h.reloads().length,before+1);assert.equal(h.reloads().at(-1)[1],2);
 h.failReload=true;await h.run('runApplication("applyPending",1,{reload:true})').catch(()=>{});await e('read-application-report').fire('click');const pending=buttons(e('application-rows'));h.tabs.get(2).url='https://other.example/new';await u.uiEvents.onUpdated(2,{url:h.tabs.get(2).url});const after=h.reloads().length;await pending.at(-1).fire('click');assert.equal(h.reloads().length,after);assert.equal(pending.at(-1).disabled,true);
});
test('N6 manual diagnostic snapshot keeps local map choice separate from stored value and defaults to redaction',async()=>{
 const h=harness();h.local.extensionEnabled=false;h.local.mapStylePreference='bright';h.chrome.runtime.id='explicit-local-id';const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);const set=u.ctx.chrome.storage.local.set;u.ctx.chrome.storage.local.set=async data=>{if(data.mapStylePreference)throw Error('write refused');return set(data);};await e('map-style-3d').fire('click');await u.run('mapStyleWrite');
 assert.ok(e('read-snapshot'),'manual snapshot entry');await e('read-snapshot').fire('click');let report=JSON.parse(e('snapshot-report').value);assert.equal(report.map.storedPreference,'bright');assert.equal(report.panelMap.currentStyle,'3d');assert.equal(report.panelMap.saveState,'error');assert.equal(report.extensionId,undefined);assert.match(e('map-state-compare').textContent,/3d.*bright.*error/s);
 e('snapshot-sensitive').checked=true;await e('snapshot-sensitive').fire('change');await e('read-snapshot').fire('click');report=JSON.parse(e('snapshot-report').value);assert.equal(report.extensionId,'explicit-local-id');e('snapshot-sensitive').checked=false;await e('snapshot-sensitive').fire('change');assert.equal(e('snapshot-report').value,'');
});
test('N1 conflict from rejected production save opens resolver even before storage notification',async()=>{
 const {h,u,e}=await setup();e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');const c=JSON.parse(JSON.stringify(u.run('uiState.config')));c.timezoneConfig.timezone='Europe/Paris';await h.run(`commitConfiguration(${JSON.stringify(c)},0)`);await e('save-environment').fire('click');assert.equal(e('external-change').hidden,false);assert.match(e('conflict-summary').textContent,/最新保存 r1/);assert.equal(u.run('uiState.revision'),0);
});
test('N1 second external revision or input during resolution requires a fresh decision',async()=>{
 const {h,u,e}=await setup();e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');e('conflict-section').value='environment';await e('read-conflicts').fire('click');h.local.configRevision=1;await e('conflict-keep').fire('click');assert.equal(u.run('uiState.revision'),0);assert.match(e('notice').textContent,/再次.*冲突/);
 const release=delay(u,'snapshot'),flight=e('conflict-adopt').fire('click');await h.settle();e('timezone').value='Europe/Berlin';await e('timezone').fire('input');release();await flight;assert.equal(e('timezone').value,'Europe/Berlin');assert.equal(u.run('uiState.revision'),0);assert.equal(u.run('dirty.has("environment")'),true);
});
test('N2 stale preview cannot be revived by changing consent and invalid JSON never writes',async()=>{
 const {h,u,e}=await setup();e('import-text').value=JSON.stringify(await h.run('exportConfiguration()'));await e('import-text').fire('input');await e('preview-import').fire('click');h.local.configRevision=1;await u.change({configRevision:{newValue:1}});e('import-webrtc').checked=true;await e('import-webrtc').fire('change');assert.equal(e('confirm-import').disabled,true);assert.equal(u.run('preview'),null);assert.deepEqual(h.local.webRtcConfig,{globalMode:'strict'});
 e('import-text').value='{"format":"ip-geolocation","config":{"unknown":true}}';await e('import-text').fire('input');await e('preview-import').fire('click');assert.equal(e('confirm-import').disabled,true);assert.match(e('state-transfer').textContent,/失败/);assert.equal(h.local.configRevision,1);
});
test('N4 all four control levels and native read refusal are reported without writes',async()=>{
 const {h,u,e}=await setup();const api=h.chrome.privacy.network.webRTCIPHandlingPolicy;let writes=0;api.set=api.clear=()=>{writes++;};
 for(const [level,label]of [['controlled_by_this_extension','本扩展控制'],['controlled_by_other_extensions','其他扩展控制'],['not_controllable','策略或浏览器限制'],['controllable_by_this_extension','可控但未由本扩展控制']]){api.get=(d,cb)=>cb({value:'default',levelOfControl:level});await e('read-webrtc-control').fire('click');assert.ok(e('webrtc-control').textContent.includes(label));}
 api.get=(d,cb)=>{h.chrome.runtime.lastError={message:'native read refused'};cb();h.chrome.runtime.lastError=null;};await e('read-webrtc-control').fire('click');assert.match(e('webrtc-control').textContent,/错误|失败/);assert.match(e('webrtc-control').textContent,/检查时间/);assert.equal(writes,0);
});
test('N6 unchecking sensitive identity invalidates delayed production snapshot',async()=>{
 const {h,u,e}=await setup();h.chrome.runtime.id='must-not-revive';e('snapshot-sensitive').checked=true;await e('snapshot-sensitive').fire('change');const release=delay(u,'diagnosticSnapshot'),flight=e('read-snapshot').fire('click');await h.settle();e('snapshot-sensitive').checked=false;await e('snapshot-sensitive').fire('change');release();await flight;assert.equal(e('snapshot-report').value,'');
});
test('E all six sections preserve only post-click input and discarded baselines are cleared',async()=>{
 const {h,u,e}=await setup();e('scope-domains').value='old.example';await e('scope-domains').fire('input');await e('reload-config').fire('click');assert.equal(u.run('sectionBaselines.scope'),undefined);
 const release=delay(u,'snapshot'),flight=e('reload-config').fire('click');await h.settle();
 for(const [id,v]of [['timezone','Asia/Tokyo'],['scope-domains','scope.example'],['excluded-domains','exclude.example'],['webrtc-mode','off'],['preset-name','new draft'],['import-text','new JSON draft']]){e(id).value=v;await e(id).fire('input');}
 release();await flight;assert.equal(u.run('dirty.size'),6);assert.equal(e('preset-name').value,'new draft');assert.equal(e('webrtc-mode').value,'off');assert.equal(e('import-text').value,'new JSON draft');
});
function delay(u,op){const send=u.ctx.chrome.runtime.sendMessage;let release;u.ctx.chrome.runtime.sendMessage=(m,cb)=>send(m,m.op===op?r=>{release=()=>cb(r)}:cb);return ()=>{assert.ok(release,'production response reached');release();};}
test('E reload discards only edits authorized at click, preserving later section input',async()=>{
 const {h,u,e}=await setup();e('timezone').value='Europe/Paris';await e('timezone').fire('input');const release=delay(u,'snapshot');const flight=e('reload-config').fire('click');await h.settle();
 e('timezone').value='Asia/Tokyo';await e('timezone').fire('input');e('excluded-domains').value='draft.example';await e('excluded-domains').fire('input');release();await flight;
 assert.equal(e('timezone').value,'Asia/Tokyo');assert.equal(e('excluded-domains').value,'draft.example');assert.deepEqual(Array.from(u.run('[...dirty]')).sort(),['environment','exclusions']);
});
