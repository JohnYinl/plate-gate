import { $, message, mutate, notice, on, text, value } from '../sidepanel.js';
import { panelState } from './panel-state.js';
import { paint } from './observations.js';
import { renderMapComparison } from './map-panel.js';

export { refreshWebRtc, invalidateApplicationTarget, mountReports, readApplicationReport };

let applicationReadGeneration=0, applicationButtons=[];
const applicationStatusLabels={synced:'已同步，网页未刷新','reload-requested':'已请求安全刷新',deferred:'等待网页加载',excluded:'排除 / 保持原生',unsupported:'受限或不支持',failed:'失败',blocked:'附加受阻',fallback:'仅使用网页脚本',stale:'目标或结果已过期'};
function invalidateApplicationTarget(tabId){
 applicationReadGeneration++;
 for(const entry of applicationButtons)if(tabId===undefined||entry.tabId===tabId){entry.stale=true;entry.button.disabled=true;entry.button.textContent='目标已变化，请更新结果';}
}
async function readApplicationReport(){
 const generation=++applicationReadGeneration;
 const [{report},tabs,snapshot]=await Promise.all([message('applicationReport'),chrome.tabs.query({}),message('snapshot')]);
 if(generation!==applicationReadGeneration)return;panelState.applicationReport=report;applicationButtons=[];$('application-rows').replaceChildren();
 if(!report){paint('application-meta','本会话尚无显式动作结果；不是网站实测。');return;}
 const globalError=report.globalError?` 全局应用失败：${String(report.globalError)}。以下页面行结果不能证明整体成功。`:'';
 paint('application-meta',`动作 ${report.action} · r${report.revision} · 时间 ${report.createdAt} · ${report.rows.length} 页（所有窗口）。处理结果不是网站实测。${snapshot.revision!==report.revision?' 配置修订已变化，旧结果不可重试。':''}${globalError}`,globalError?'error':'neutral');
 for(const row of report.rows){
  const live=tabs.find(t=>t.id===row.tabId),stale=row.status==='stale'||snapshot.revision!==report.revision||!live||(live.pendingUrl||live.url)!==row.url;
  const detail=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('pre'),button=document.createElement('button');
  summary.textContent=`标签 ${row.tabId} · ${stale?'已过期':applicationStatusLabels[row.status]||row.status} · ${row.title||row.url}`;
  body.textContent=`状态：${row.status} · ${applicationStatusLabels[row.status]||'未知状态'}\n原因：${row.reason}\n目标：${row.url}\n修订：r${report.revision} · 时间：${report.createdAt}\n动作：${report.action} · 报告：${report.id}`;
  button.textContent=stale?'目标已过期，不可重试':row.retryable?'确认并仅重试此页':'此结果无需 / 不可重试';button.disabled=stale||!row.retryable;
  const entry={tabId:row.tabId,button,stale};applicationButtons.push(entry);let running=false;
  button.addEventListener('click',async()=>{
   if(running||entry.stale||button.disabled)return;
   if(!confirm(`仅重试标签 ${row.tabId}\n${row.url}\n基于 r${report.revision}，可能安全刷新此页；请先保存该页表单。`))return;
   running=true;button.disabled=true;
   try{await mutate('retryApplication',{revision:report.revision,reportId:report.id,tabId:row.tabId,url:row.url});notice('已请求仅重试选定页；请查看处理结果，尚非网站实测。');}
   catch(error){notice(error.message,true);}
   finally{running=false;entry.stale=true;button.disabled=true;}
  });
  detail.append(summary,body,button);$('application-rows').append(detail);
 }
}

let webRtcReadGeneration=0;

let snapshotGeneration=0,snapshotHasSensitive=false;

async function readSnapshot(){
 const generation=++snapshotGeneration,includeSensitive=$('snapshot-sensitive').checked;
 const panelMap={currentStyle:panelState.mapStylePreference,storedPreference:panelState.mapStoredPreference,readState:panelState.mapReadState,saveState:panelState.mapSaveState};
 text('snapshot-status','只读采集中…');
 try{const {snapshot}=await message('diagnosticSnapshot',{includeSensitive});if(generation!==snapshotGeneration||includeSensitive!==$('snapshot-sensitive').checked)return;
 panelState.snapshotMap=snapshot.map;snapshotHasSensitive=includeSensitive;renderMapComparison();value('snapshot-report',JSON.stringify({...snapshot,panelMap},null,2));text('snapshot-status',`检查时间：${snapshot.checkedAt} · ${includeSensitive?'含明确授权的本地身份，分享前检查':'默认脱敏'} · 无自动上传。侧栏状态取自请求起点。`);
 }catch(error){if(generation===snapshotGeneration){value('snapshot-report','');text('snapshot-status','读取失败：'+error.message);panelState.snapshotMap={storedPreference:null,readStatus:'error'};renderMapComparison();}throw error;}
}

let diagnosticGeneration=0;

function mountReports() {
  on('read-application-report','click',readApplicationReport);
  on('read-webrtc-control','click',refreshWebRtc);
  on('fold-webrtc','toggle',()=>{if($('fold-webrtc').open)refreshWebRtc();});
  chrome.privacy?.network?.webRTCIPHandlingPolicy?.onChange?.addListener(()=>refreshWebRtc());
  on('snapshot-sensitive','change',()=>{snapshotGeneration++;snapshotHasSensitive=false;value('snapshot-report','');text('snapshot-status','选项已改变，请重新读取；此前快照不可复制。');});
  on('read-snapshot','click',readSnapshot);
  on('read-map-snapshot','click',readSnapshot);
  on('copy-snapshot','click',async()=>{if(!$('snapshot-report').value)throw Error('请先读取当前快照');try{await navigator.clipboard.writeText($('snapshot-report').value);notice(snapshotHasSensitive?'已复制含身份快照；分享前检查。':'已复制默认脱敏快照。');}catch{$('snapshot-report').focus();$('snapshot-report').select();notice('剪贴板不可用，已选中快照，请手动复制。');}});
  on('read-diagnostics','click',async()=>{const generation=++diagnosticGeneration;const {report}=await message('diagnostics');if(generation===diagnosticGeneration)value('diagnostic-report',JSON.stringify(report,null,2));});
  on('copy-diagnostics','click',async()=>{if(!$('diagnostic-report').value)throw Error('先预览报告');try{await navigator.clipboard.writeText($('diagnostic-report').value);notice('已复制脱敏报告');}catch{$('diagnostic-report').focus();$('diagnostic-report').select();notice('剪贴板不可用：已选中报告，请手动复制');}});
  on('clear-diagnostics','click',async()=>{if(!confirm('清空本浏览器会话的近期诊断事件？'))return;const generation=++diagnosticGeneration;value('diagnostic-report','');const {report}=await message('clearDiagnostics');if(generation===diagnosticGeneration)value('diagnostic-report',JSON.stringify(report,null,2));});
}

async function refreshWebRtc(){
   const generation=++webRtcReadGeneration;const startedAt=new Date().toISOString();text('webrtc-control','正在读取浏览器设置…');
   try{const {control}=await message('webRtcControl');if(generation!==webRtcReadGeneration)return;
   const policies={disable_non_proxied_udp:'严格模式',default_public_interface_only:'兼容模式',default:'浏览器默认',default_public_and_private_interfaces:'默认公网和内网接口'};
   const choices={strict:'严格模式',compatible:'兼容模式',off:'交给浏览器或其他扩展管理'};
   const labels={controlled_by_this_extension:'本扩展控制',controlled_by_other_extensions:'其他扩展控制',not_controllable:'不可控制（策略或浏览器限制）',controllable_by_this_extension:'可控但未由本扩展控制'};
   if(!panelState.uiState)return;
   const owner={controlled_by_this_extension:'PlateGate 管理',controlled_by_other_extensions:'其他扩展管理',not_controllable:'浏览器策略限制',controllable_by_this_extension:'PlateGate 未接管'};
   const saved=panelState.uiState.config.webRtcConfig.globalMode;
   const expected=panelState.uiState.enabled && saved!=='off';
   const ours=control.levelOfControl==='controlled_by_this_extension';
   const mismatch=expected!==ours || (ours && control.policy!==({strict:'disable_non_proxied_udp',compatible:'default_public_interface_only'})[saved]);
   text('webrtc-live',control.available
     ? '当前生效 · '+(policies[control.policy]||'未知')+' · '+owner[control.levelOfControl]+'\n已保存 · '+choices[saved]+(mismatch?'（未生效）':!panelState.uiState.enabled?'（总开关已关闭）':'')
     : '暂时无法核实浏览器策略');
   text('webrtc-control',`检查时间：${control.checkedAt}\n浏览器当前使用：${policies[control.policy]||'未知'}（${control.policy??'未知'}）\n控制者：${labels[control.levelOfControl]||'未知'} (${control.levelOfControl??'未知'})\nAPI：${control.available?'可用':'不可用'}${control.error?'\n读取错误：'+control.error:''}\n你的选择：${choices[panelState.uiState.config.webRtcConfig.globalMode]||'未知'} · 总开关${panelState.uiState.enabled?'开启':'关闭'}（不代表实际值）`);
   }catch(error){if(generation!==webRtcReadGeneration)return;text('webrtc-live','暂时无法核实浏览器策略');text('webrtc-control',`检查时间：${startedAt}\n读取失败：${error.message}\n浏览器策略 / 控制者未知；未修改策略。`);}
}
