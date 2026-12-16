'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const {uiHarness}=require('./ui-harness.cjs');
const plan={name:'東京',latitude:null,longitude:null,timezone:'Asia/Tokyo',plan:{location:'keep',timezone:'fixed',language:{enabled:true,language:'ja-JP',languages:['ja-JP','ja'],acceptLanguage:'ja-JP,ja;q=0.9'}}};
test('地域预设可预览、保存、切换，并保持坐标与全局隐私选项',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id),before=u.run('JSON.stringify(uiState.config.manualLocationConfig)');
 for(const [id,v] of Object.entries({name:'東京','location-mode':'keep',timezone:'Asia/Tokyo','language-mode':'custom',languages:'ja-JP, ja',header:'ja-JP,ja;q=0.9'})){
  e('preset-'+id).value=v;await e('preset-'+id).fire(id.endsWith('mode')?'change':'input');
 }
 await e('preset-save').fire('click');assert.deepEqual(h.local.locationPresets,[plan]);
 e('preset-quick').value='東京';await e('preset-quick').fire('change');assert.match(e('plan-preview').textContent,/ja-JP/);
 const globals=()=>u.run('JSON.stringify([uiState.config.webRtcConfig,uiState.config.workerConfig])'),old=globals();
 await e('apply-preset').fire('click');assert.equal(h.local.languageConfig.language,'ja-JP');assert.equal(h.local.timezoneConfig.timezone,'Asia/Tokyo');
 assert.equal(u.run('JSON.stringify(uiState.config.manualLocationConfig)'),before);assert.equal(old,globals());assert.equal(h.reloads().length,0);
});
test('格式 6 可重新导入，回退只省略扩展预设',async()=>{
 const h=harness();h.local.locationPresets=[plan,{name:'London',latitude:51,longitude:0,timezone:'Europe/London'}];
 const d=await h.run('exportConfiguration()');assert.equal(d.schemaVersion,6);
 const read=doc=>h.run('validateConfigurationDocument('+JSON.stringify(doc)+')');
 assert.equal(read(d).locationPresets.length,2);
 for(const [op,v] of [['exportLegacy',4],['exportV5',5]]){
  const {document}=await h.run('handleV2({op:"'+op+'"})');assert.equal(document.schemaVersion,v);assert.equal(read(document).locationPresets[0].name,'London');assert.equal(document.config.locationPresets.length,1);
 }
 d.schemaVersion=5;assert.throws(()=>read(d));d.schemaVersion=6;
 d.config.locationPresets[0].plan.language.acceptLanguage='bad\nvalue';assert.throws(()=>read(d));
});
test('自动模式保留原生增强偏好，恢复语言保留原草稿',()=>{
 const h=harness(),p={...plan,timezone:'',plan:{location:'auto',timezone:'auto',language:{...plan.plan.language,enabled:false}}};
 const c=h.run('(()=>{const c={manualLocationConfig:{enabled:true},timezoneConfig:{nativeEnhancement:true},languageConfig:{enabled:true,language:"fr"}};applyRegionPlan(c,'+JSON.stringify(p)+');return c})()');
 assert.equal(c.languageConfig.language,'fr');assert.equal(c.languageConfig.enabled,false);assert.equal(c.timezoneConfig.nativeEnhancement,true);assert.equal(c.timezoneConfig.mode,'auto');assert.equal(c.manualLocationConfig.enabled,false);
});
