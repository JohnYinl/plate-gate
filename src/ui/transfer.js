import { panelState } from './panel-state.js';
import { $, invalidatePreview, markDirty, message, mutate, notice, on, sectionBaselines, text, value } from '../sidepanel.js';
import { ConfigurationDiff } from '../configuration-diff.js';
import { showDiff } from './drafts.js';

export { mountTransfer };

async function downloadConfiguration(legacy=false){if(legacy&&(panelState.uiState.config.manualLocationConfig?.precision||panelState.uiState.config.locationPresets.some(p=>p.plan))&&!confirm('回退文件将省略新版地域预设和位置精度设置，继续吗？'))return;if(!confirm('导出包含站点和位置信息的敏感本地 JSON 文件？'))return;const {document:doc}=await message(legacy===5?'exportV5':legacy?'exportLegacy':'export');const url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='plate-gate-schema'+doc.schemaVersion+(legacy?'-rollback':'')+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notice(legacy?'已生成回退配置，不含新版地域预设和位置精度设置':'已生成配置文件（不含运行态/诊断）');}

function effectiveImportConfig(){
 if(!panelState.preview||panelState.preview.revision!==panelState.uiState.revision)throw Error('导入预览已过期，请重新校验');
 const config=ConfigurationDiff.clone(panelState.preview.config);if(!$('import-webrtc').checked)config.webRtcConfig=ConfigurationDiff.clone((panelState.preview.baseline||panelState.uiState.config).webRtcConfig);if(!$('import-worker').checked)config.workerConfig=ConfigurationDiff.clone((panelState.preview.baseline||panelState.uiState.config).workerConfig);return config;
}
function renderImportPreview(){
 if(!panelState.preview||panelState.preview.revision!==panelState.uiState.revision){invalidatePreview();return;}
 const effective=effectiveImportConfig();showDiff('import-diff',ConfigurationDiff.rows(panelState.preview.baseline,panelState.preview.baseline,effective),false);
 text('import-effect',`校验通过 r${panelState.preview.revision} · 后台脚本保护（高级） ${$('import-worker').checked?'已独立授权':'未授权，保留现有设置'}：${effective.workerConfig.sharedWorkerEnabled?'开启':'关闭'}。连接前可能读到系统设置，连接也可能无法自动断开。 · WebRTC ${$('import-webrtc').checked?'将立即影响浏览器全局':'未授权，保留当前保存策略'}：${effective.webRtcConfig.globalMode}（文件：${panelState.preview.config.webRtcConfig.globalMode}）。${!panelState.uiState.enabled?'总开关关闭，保存策略不代表当前接管。':''} ${$('import-open-tabs').checked?'已授权安全刷新所有窗口的匹配页面，加载中延后。':'不自动刷新已开页面；已打开的网页可能需要手动刷新。'} 地图风格为独立本地偏好，不导入。`);
}

function mountTransfer() {
  on('export-config','click',()=>downloadConfiguration(false));
  on('export-v5','click',()=>downloadConfiguration(5));
  on('export-legacy','click',()=>downloadConfiguration(true));
  on('import-file','change',async()=>{markDirty('transfer');const generation=panelState.transferGeneration,file=$('import-file').files?.[0];if(!file)return;if(file.size>1500000)throw Error('配置文件过大');const contents=await file.text();if(generation!==panelState.transferGeneration)return;value('import-text',contents);markDirty('transfer');});
  on('preview-import','click',async()=>{invalidatePreview();const generation=panelState.transferGeneration,contents=$('import-text').value,revision=panelState.uiState.revision;const r=await message('previewImport',{text:contents});if(generation!==panelState.transferGeneration||contents!==$('import-text').value||revision!==panelState.uiState.revision||r.preview.revision!==revision)return;panelState.preview={...r.preview,baseline:ConfigurationDiff.clone(panelState.uiState.config)};sectionBaselines.transfer={revision,config:ConfigurationDiff.clone(panelState.uiState.config)};renderImportPreview();text('import-preview',(panelState.preview.warnings||[]).join('\n')+'\n校验通过 · 基于配置版本 '+panelState.preview.revision+'\n变化字段：'+(panelState.preview.changes.join('、')||'无')+'\n以下预览包含敏感配置，仅在本页显示：\n'+JSON.stringify(panelState.preview.config,null,2));$('confirm-import').disabled=false;notice('预览未写入任何配置。确认应用策略后再导入。');});
  on('confirm-import','click',async()=>{if(!panelState.preview)throw Error('请先校验预览');if(!confirm('确认导入此预览？未分别勾选 WebRTC / 独立Worker 确认时保留各自现有策略。'))return;const saved=panelState.preview;try{await mutate('commit',{config:effectiveImportConfig(),revision:saved.revision,webRtcConfirmed:$('import-webrtc').checked,workerConfirmed:$('import-worker').checked,applyOpenTabs:$('import-open-tabs').checked},'transfer');notice('导入完成；配置已保存，未独立授权的 WebRTC / Worker 设置保持不变。');}finally{$('confirm-import').disabled=true;}});
  for(const id of ['import-webrtc','import-worker','import-open-tabs'])on(id,'change',renderImportPreview);
}
