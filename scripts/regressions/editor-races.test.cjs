const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');
const {uiHarness}=require('./ui-harness.cjs');
async function setup(){
 const h=harness();h.local.locationPresets=[{name:'A',latitude:1,longitude:2,timezone:'UTC'},{name:'B',latitude:3,longitude:4,timezone:'Asia/Tokyo'}];
 const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('preset-editor').value='A';await e('preset-editor').fire('change');return {h,u,e};
}
test('editor reload: explicit discard reload synchronizes identity, selector and latest fields before save',async()=>{
 const {h,u,e}=await setup();h.local.locationPresets[0].latitude=9;h.local.configRevision=(u.run('uiState.revision')||0)+1;
 await e('reload-config').fire('click');assert.equal(e('preset-lat').value,'9');assert.equal(u.run('loadedPresetName'),'A');assert.equal(e('preset-editor').value,'A');
 await e('preset-save').fire('click');assert.equal(h.local.locationPresets.find(p=>p.name==='A').latitude,9);
});
test('import race: editing text invalidates an in-flight production preview response',async()=>{
 const {h,u,e}=await setup();const doc=await h.run('exportConfiguration()');doc.config.locationPresets[0].latitude=7;
 e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');
 const send=u.ctx.chrome.runtime.sendMessage;let release;
 u.ctx.chrome.runtime.sendMessage=(m,cb)=>send(m,m.op==='previewImport'?r=>{release=()=>cb(r);}:cb);
 const flight=e('preview-import').fire('click');await h.settle();assert.equal(typeof release,'function');
 e('import-text').value='{}';await e('import-text').fire('input');release();await flight;
 assert.equal(e('confirm-import').disabled,true);assert.equal(u.run('preview'),null);
 await e('confirm-import').fire('click');assert.equal(h.local.locationPresets[0].latitude,1);
});
test('preset save race: rename A to C acknowledgement cannot steal selected B identity',async()=>{
 const {h,u,e}=await setup();e('preset-name').value='C';await e('preset-name').fire('input');
 const send=u.ctx.chrome.runtime.sendMessage;let release;
 u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='presetSave')release=()=>send(m,cb);else send(m,cb);};
 const flight=e('preset-save').fire('click');await h.settle();e('preset-editor').value='B';await e('preset-editor').fire('change');
 release();await flight;assert.equal(u.run('loadedPresetName'),'B');assert.equal(e('preset-editor').value,'B');assert.equal(e('preset-name').value,'B');assert.equal(e('preset-lat').value,'3');
 u.ctx.chrome.runtime.sendMessage=send;await e('preset-save').fire('click');assert.deepEqual(h.local.locationPresets.map(p=>p.name),['C','B']);
});
test('diagnostic version: production report uses current manifest version and unchanged whitelist',async()=>{
 const h=harness();const manifest=require('../../src/manifest.json');h.chrome.runtime.getManifest=()=>manifest;
 const report=await h.run('diagnosticReport()');assert.equal(report.version,manifest.version);assert.deepEqual(Object.keys(report).sort(),['events','scope','version']);
 h.chrome.runtime.getManifest=()=>({...manifest,version:'9.8.7'});assert.equal((await h.run('diagnosticReport()')).version,'9.8.7');
});

test('editor reload: clean external refresh adopts fields; dirty conflict preserves draft and old revision',async()=>{
 for(const draft of [false,true]){
 const {h,u,e}=await setup();const revision=u.run('uiState.revision');
 if(draft){e('preset-lat').value='8';await e('preset-lat').fire('input');}
 h.local.locationPresets[0].latitude=9;h.local.configRevision=revision+1;await u.change({configRevision:{newValue:revision+1}});
 assert.equal(e('preset-lat').value,draft?'8':'9');assert.equal(u.run('uiState.revision'),draft?revision:revision+1);
 if(draft){await e('preset-save').fire('click');assert.equal(h.local.locationPresets[0].latitude,9);assert.match(e('notice').textContent,/冲突/);}
 }
});
test('import race: undo, identical re-edit, external revision and explicit reload reject old preview',async()=>{
 for(const action of ['undo','same-text','revision','reload']){
 const {h,u,e}=await setup();const contents=JSON.stringify(await h.run('exportConfiguration()'));e('import-text').value=contents;await e('import-text').fire('input');
 const send=u.ctx.chrome.runtime.sendMessage;let release;u.ctx.chrome.runtime.sendMessage=(m,cb)=>send(m,m.op==='previewImport'?r=>{release=()=>cb(r);}:cb);
 const flight=e('preview-import').fire('click');await h.settle();assert.equal(typeof release,'function');
 if(action==='undo')await e('undo-transfer').fire('click');
 if(action==='same-text')await e('import-text').fire('input');
 if(action==='revision'){h.local.configRevision=u.run('uiState.revision')+1;await u.change({configRevision:{newValue:h.local.configRevision}});}
 if(action==='reload')await e('reload-config').fire('click');
 release();await flight;assert.equal(e('confirm-import').disabled,true,action);assert.equal(u.run('preview'),null,action);
 }
});
test('import race: choosing file immediately invalidates preview; older file read never replaces newer text',async()=>{
 const {h,u,e}=await setup();const contents=JSON.stringify(await h.run('exportConfiguration()'));e('import-text').value=contents;await e('import-text').fire('input');await e('preview-import').fire('click');assert.equal(e('confirm-import').disabled,false);
 let resolve;e('import-file').files=[{size:contents.length,text:()=>new Promise(r=>resolve=r)}];const flight=e('import-file').fire('change');await h.settle();assert.equal(e('confirm-import').disabled,true);
 e('import-text').value='new typed text';await e('import-text').fire('input');resolve(contents);await flight;assert.equal(e('import-text').value,'new typed text');
});
test('import normal: latest validated document commits through production background',async()=>{
 const {h,u,e}=await setup();const doc=await h.run('exportConfiguration()');doc.config.locationPresets[0].latitude=7;
 e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');await e('preview-import').fire('click');assert.equal(e('confirm-import').disabled,false);
 await e('confirm-import').fire('click');assert.equal(h.local.locationPresets[0].latitude,7);assert.equal(e('confirm-import').disabled,true);
});
test('preset save: normal rename remains populated and new typing retains correct renamed record identity',async()=>{
 for(const typing of [false,true]){
 const {h,u,e}=await setup();e('preset-name').value='C';await e('preset-name').fire('input');
 const send=u.ctx.chrome.runtime.sendMessage;let release;u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='presetSave')release=()=>send(m,cb);else send(m,cb);};
 const flight=e('preset-save').fire('click');await h.settle();if(typing){e('preset-name').value='D';await e('preset-name').fire('input');e('preset-lat').value='8';await e('preset-lat').fire('input');}
 release();await flight;assert.equal(u.run('loadedPresetName'),'C');assert.equal(e('preset-editor').value,'C');assert.equal(e('preset-name').value,typing?'D':'C');assert.equal(e('preset-lat').value,typing?'8':'1');assert.equal(u.run("dirty.has('presets')"),typing);
 u.ctx.chrome.runtime.sendMessage=send;await e('preset-save').fire('click');assert.deepEqual(h.local.locationPresets.map(p=>p.name),[typing?'D':'C','B']);
 }
});
test('preset save race: selecting B then A and typing keeps newer draft dirty after old acknowledgement',async()=>{
 const {h,u,e}=await setup();e('preset-lat').value='7';await e('preset-lat').fire('input');const send=u.ctx.chrome.runtime.sendMessage;let release;
 u.ctx.chrome.runtime.sendMessage=(m,cb)=>{if(m.op==='presetSave')release=()=>send(m,cb);else send(m,cb);};const flight=e('preset-save').fire('click');await h.settle();
 for(const name of ['B','A']){e('preset-editor').value=name;await e('preset-editor').fire('change');}
 e('preset-lat').value='8';await e('preset-lat').fire('input');release();await flight;assert.equal(e('preset-lat').value,'8');assert.equal(u.run("dirty.has('presets')"),true);assert.equal(h.local.locationPresets[0].latitude,7);
});
