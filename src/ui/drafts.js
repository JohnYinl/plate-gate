import { readPrecision, $, checked, dirty, invalidatePreview, list, message, notice, on, render, sectionBaselines, sectionEdits, sections, text, value } from '../sidepanel.js';
import { panelState } from './panel-state.js';
import { ConfigurationDiff } from '../configuration-diff.js';
import { readRegionPreset, restorePresetEditor } from './presets.js';

export { actionSection, assertSectionBaseline, mountDrafts, pendingSections, readConflicts, renderConflicts, renderSectionStates, sectionErrors, showDiff };

const sectionErrors={},pendingSections=new Set();
function renderSectionStates(){
 for(const section of Object.keys(sections)){
  let state=pendingSections.has(section)?'保存中 / 操作处理中':sectionErrors[section]?'失败：'+sectionErrors[section]:dirty.has(section)?'尚未保存':'已保存';
  if(section==='presets'&&!pendingSections.has(section)&&!sectionErrors[section]&&!dirty.has(section)&&!panelState.loadedPresetName)state='新建预设 · 未选择已保存项';
  if(section==='worker'&&panelState.uiState?.workerApplication)state+=' · '+panelState.uiState.workerApplication.reason;
  else if(['environment','scope','exclusions'].includes(section)&&panelState.uiState?.pendingApplication)state+=' · 待应用：'+panelState.uiState.pendingApplication.reason;
  if(section==='webrtc'&&panelState.uiState?.webRtcApplication?.state==='error')state+=' · 上次应用失败，请重试';
  text('state-'+section,state);if($('state-'+section))$('state-'+section).className=sectionErrors[section]||section==='worker'&&panelState.uiState?.workerApplication?.state==='error'||section==='webrtc'&&panelState.uiState?.webRtcApplication?.state==='error'?'state-error':'state-neutral';
 }
}

// Baselines belong to drafts, not the shared revision of the latest acknowledged config.
function sectionConfig(config,section){
 if(section==='environment')return Object.fromEntries(['languageConfig','timezoneConfig','manualLocationConfig'].map(k=>[k,config[k]]));
 if(section==='scope')return {mode:config.siteScopeConfig.mode,domains:config.siteScopeConfig.domains};
 if(section==='exclusions')return {excludedDomains:config.excludedDomains};
 if(section==='webrtc')return config.webRtcConfig;
 if(section==='worker')return config.workerConfig;
 if(section==='presets')return {locationPresets:config.locationPresets};
 return config;
}
function sectionDraft(section){
 const c=ConfigurationDiff.clone(panelState.uiState.config);
 if(section==='environment'){
  c.languageConfig={enabled:$('language-enabled').checked,language:$('language').value,languages:list($('languages').value),acceptLanguage:$('accept-language').value};
  c.timezoneConfig={enabled:$('timezone-enabled').checked,mode:$('timezone-mode').value,timezone:$('timezone').value,nativeEnhancement:$('timezone-native').checked};
  const number=id=>$(id).value.trim()===''?null:Number.isFinite(Number($(id).value))?Number($(id).value):$(id).value;
  c.manualLocationConfig={enabled:$('manual-enabled').checked,latitude:number('manual-lat'),longitude:number('manual-lng'),...readPrecision()};
 }else if(section==='scope'){c.siteScopeConfig.mode=$('scope-mode').value;c.siteScopeConfig.domains=list($('scope-domains').value);}
 else if(section==='exclusions')c.excludedDomains=list($('excluded-domains').value);
 else if(section==='webrtc')c.webRtcConfig={globalMode:$('webrtc-mode').value};
 else if(section==='worker')c.workerConfig={sharedWorkerEnabled:$('worker-enabled').checked};
 else if(section==='presets'){c.locationPresets=c.locationPresets.filter(p=>p.name!==panelState.loadedPresetName);c.locationPresets.push(readRegionPreset(true));}
 else if(section==='transfer'){try{return JSON.parse($('import-text').value).config||{raw:$('import-text').value};}catch{return {raw:$('import-text').value};}}
 return sectionConfig(c,section);
}
function showDiff(id,rows,threeWay=true){
 const container=$(id);container.replaceChildren();
 if(!rows.length){const p=document.createElement('p');p.textContent='无字段变化';container.append(p);return;}
 for(const row of rows){const detail=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('pre');summary.textContent=row.path||'配置';
  body.textContent=(threeWay?'开始编辑时：'+ConfigurationDiff.display(row.base)+'\n':'')+(threeWay?'最新保存：':'当前保存：')+ConfigurationDiff.display(row.latest)+'\n'+(threeWay?'本区草稿：':'有效导入：')+ConfigurationDiff.display(row.draft)+(row.added?'\n新增：'+ConfigurationDiff.display(row.added)+'\n删除：'+ConfigurationDiff.display(row.removed):'');
  detail.append(summary,body);container.append(detail);
 }
}
function renderConflicts(){
 if(!panelState.uiState)return;const section=$('conflict-section').value||'environment',base=sectionBaselines[section]||panelState.uiState,latest=panelState.latestExternal||panelState.uiState;
 const unresolved=[...dirty].some(s=>sectionBaselines[s]&&!ConfigurationDiff.equal(sectionConfig(sectionBaselines[s].config,s),sectionConfig(latest.config,s)));
 $('external-change').hidden=!panelState.latestExternal&&!unresolved;
 text('conflict-summary',`开始编辑时 r${base.revision} / 最新保存 r${latest.revision} / 草稿：${dirty.has(section)?'未保存':'无修改'}。只处理选定区。`);
 showDiff('conflict-diff',ConfigurationDiff.rows(sectionConfig(base.config,section),sectionConfig(latest.config,section),sectionDraft(section)));
}
async function readConflicts(){const generation=++panelState.conflictGeneration,s=await message('snapshot');if(generation!==panelState.conflictGeneration)return;panelState.latestExternal=s;renderConflicts();}
function assertSectionBaseline(section){
 if(!section||!dirty.has(section)||!sectionBaselines[section])return;
 const base=sectionBaselines[section];
 if(!ConfigurationDiff.equal(sectionConfig(base.config,section),sectionConfig(panelState.uiState.config,section))){panelState.latestExternal=panelState.uiState;value('conflict-section',section);renderConflicts();throw Error('配置冲突：本区仍基于旧值，请比较并明确解决选定区。');}
}
async function resolveConflict(keep){
 const section=$('conflict-section').value||'environment',shown=panelState.latestExternal,edit=sectionEdits[section]||0;
 if(!shown)throw Error('请先读取最新并比较');
 if(!confirm((keep?'保留你的修改，稍后手动保存':'放弃这里的修改，使用最新保存的设置')+'？其他区不变，不刷新网页。'))return;
 const generation=++panelState.conflictGeneration,latest=await message('snapshot');
 if(generation!==panelState.conflictGeneration||section!==($('conflict-section').value||'environment')||edit!==(sectionEdits[section]||0)){notice('等待期间输入已变化，未解决；请重新比较。',true);return;}
 if(latest.revision!==shown.revision){panelState.latestExternal=latest;renderConflicts();notice('再次发生配置冲突；请审阅最新差异后重新确认。',true);return;}
 invalidatePreview();panelState.configurationReadGeneration++;
 if(keep&&dirty.has(section))sectionBaselines[section]={revision:latest.revision,config:ConfigurationDiff.clone(latest.config)};
 else {dirty.delete(section);delete sectionBaselines[section];if(section==='presets')panelState.presetIdentityGeneration++;if(section==='transfer'){value('import-text','');value('import-file','');text('import-preview','尚未预览');}}
 delete sectionErrors[section];render(latest);panelState.latestExternal=null;renderConflicts();notice(keep?'已保留你的修改。请记得保存，导入文件请重新校验。':'已使用最新设置；其他草稿及基线保留。');
}

function actionSection(id){
 if(id.startsWith('save-'))return id==='save-apply-environment'?'environment':id.slice(5);
 if(['preview-import','confirm-import'].includes(id))return 'transfer';
 if(['preset-save','preset-delete'].includes(id))return 'presets';
 for(const s of ['scope','exclusions'])if(id===s+'-add'||id===s+'-add-current')return s;
 return null;
}

function mountDrafts() {
  for(const section of ['environment','webrtc','worker','presets','transfer'])on('undo-'+section,'click',()=>{
   dirty.delete(section);delete sectionErrors[section];
   if(section==='presets'){panelState.presetIdentityGeneration++;sectionEdits.presets=(sectionEdits.presets||0)+1;restorePresetEditor();}
   if(section==='transfer'){invalidatePreview();value('import-text','');value('import-file','');text('import-preview','尚未预览');checked('import-webrtc',false);checked('import-worker',false);checked('import-open-tabs',false);$('confirm-import').disabled=true;}
   if(section==='webrtc')checked('webrtc-confirm',false);
   if(section==='worker')checked('worker-confirm',false);
   render(panelState.uiState);notice('已恢复本区最近已保存值，其他草稿保留。');
  });
  on('read-conflicts','click',readConflicts);
  on('conflict-section','change',()=>{panelState.conflictGeneration++;renderConflicts();});
  on('conflict-adopt','click',()=>resolveConflict(false));
  on('conflict-keep','click',()=>resolveConflict(true));
}
