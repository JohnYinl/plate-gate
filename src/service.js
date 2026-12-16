import { readWebRtcControl } from './background/webrtc.js';
import { applyPendingConfiguration, applyRegionPlan, booleanValue, commitConfiguration, exportConfiguration, previewConfigurationImport, queueConfiguration, readConfiguration } from './configuration.js';
import { hostnameOf, isAttachableUrl, isPrivateOrLocalHostname } from './background/environment.js';
import { checkedTarget, clearDiagnostics, diagnosticReport, diagnosticSnapshot, runSelfCheck } from './diagnostics.js';
import { EnvironmentStore } from './background/environment-store.js';
import { getEnvironmentStatus } from './background/session-status.js';
import { applicationRow, beginApplication, getApplicationReport, putApplicationRow, repairApplication, retryApplication, settleApplication } from './application.js';
import { updateGeolocation } from './background/location.js';
import { setExtensionEnabled } from './background/lifecycle.js';
import { attachedTabIds, attachingTabs, debuggerStateByTab } from './background/sessions.js';
import { fallbackSpoofTabs } from './background/fallback.js';

export { handleV2 };

async function handleV2(r){
 switch(r.op){
  case 'snapshot':return readConfiguration(true);
  case 'targets':return {tabs:(await chrome.tabs.query({})).filter(t=>isAttachableUrl(t.url)).map(t=>({id:t.id,url:t.url,title:t.title||t.url}))};
  case 'status':{
   const tab=await checkedTarget(r.tabId,r.url);
   const context=await EnvironmentStore.forUrl(tab.pendingUrl||tab.url);
   const {host,inScope,snapshot}=context;
   const state=await getEnvironmentStatus(tab.id,context,tab);
   await checkedTarget(tab.id,r.url);
   return {state:{...state,enabled:snapshot.enabled,host,inScope,privateHost:isPrivateOrLocalHostname(host),
    excludedRules:snapshot.excludedDomains.filter(d=>host===d||host.endsWith('.'+d))}};
  }
  case 'webRtcControl':return {control:await readWebRtcControl()};
  case 'diagnosticSnapshot':return {snapshot:await diagnosticSnapshot({includeSensitive:r.includeSensitive===true})};
  case 'applicationReport':return {report:await getApplicationReport()};
  case 'retryApplication':return retryApplication(r);
  case 'selfCheck':return {result:await runSelfCheck(r.tabId,r.url,r.geolocation===true)};
  case 'repair':return repairApplication(r);
  case 'refreshGeo':return {geo:await updateGeolocation(true)};
  case 'export':return {document:await exportConfiguration()};
  case 'exportV5':
  case 'exportLegacy':{
   const document=await exportConfiguration();
   delete document.config.manualLocationConfig.precision;
   const presets=document.config.locationPresets;
   document.config.locationPresets=presets.filter(p=>!p.plan);
   if(r.op==='exportV5'){document.schemaVersion=5;return {document,omitted:presets.length-document.config.locationPresets.length};}
   document.schemaVersion=4;delete document.config.timezoneConfig.nativeEnhancement;return {document,warning:'旧版配置不含原生增强选项，2.4.1时区仍依赖CDP'};}
  case 'previewImport':return {preview:await previewConfigurationImport(r.text)};
  case 'commit':return commitConfiguration(r.config,r.revision,{webRtcConfirmed:r.webRtcConfirmed===true,retryWebRtc:r.retryWebRtc===true,workerConfirmed:r.workerConfirmed===true,applyOpenTabs:r.applyOpenTabs===true});
  case 'applyPending':return applyPendingConfiguration(r.revision);
  case 'diagnostics':return {report:await diagnosticReport()};
  case 'clearDiagnostics':await clearDiagnostics();return {report:await diagnosticReport()};
  case 'enable':return queueConfiguration(async()=>{
   const c=await readConfiguration();if(c.revision!==r.revision)throw Error('配置冲突：请重载');booleanValue(r.enabled);
   const report=await beginApplication(r.enabled?'enable':'disable',c.revision+1);
   let state,error;try{state=await setExtensionEnabled(r.enabled,{revision:c.revision+1});}catch(e){error=e;}
   try{for(const tab of await chrome.tabs.query({})){
    if(!Number.isInteger(tab.id))continue;
    const runtime=debuggerStateByTab.get(tab.id);
    const status=!isAttachableUrl(tab.url)?'unsupported':runtime?.status==='error'||runtime?.failures?.length?'failed':r.enabled?(runtime?.status==='blocked'?'blocked':attachedTabIds.has(tab.id)?'synced':fallbackSpoofTabs.has(tab.id)?'fallback':'excluded'):attachedTabIds.has(tab.id)?'failed':attachingTabs.has(tab.id)?'deferred':'excluded';
    await putApplicationRow(report.id,applicationRow(tab,status,status==='deferred'?'WAITING_FOR_OLD_ATTACHMENT_CLEANUP':error?'EXTENSION_TRANSITION_FAILED':r.enabled?'ENABLE_PROCESSED':'EXTENSION_DISABLED',['failed','blocked','fallback'].includes(status)));
   }
   }catch(reportError){if(error)throw error;throw Object.assign(Error('总开关已保存，但逐页结果记录失败；请重新读取或重试'),{saved:true,revision:c.revision+1,pendingApplication:(await readConfiguration()).pendingApplication});}
   if(error)throw error;
   await settleApplication(report,{clearPending:false});
   return {...await readConfiguration(),state,applicationReport:await getApplicationReport()};
  });
 }
 const current=await readConfiguration();if(current.revision!==r.revision)throw Error('配置冲突：请重载最新配置');
 const c=current.config;
 switch(r.op){
  case 'exclude':{
   const tab=await checkedTarget(r.tabId,r.url);const host=hostnameOf(tab.url);
   if(isPrivateOrLocalHostname(host))throw Error('局域网与本机地址始终排除');
   const matches=c.excludedDomains.filter(d=>host===d||host.endsWith('.'+d));
   if(matches.some(d=>d!==host)&&r.confirmParentRemoval!==true)throw Error('父域排除影响其他子域，请在排除名单中明确移除对应父域规则');
   c.excludedDomains=matches.length?c.excludedDomains.filter(d=>!matches.includes(d)):[...c.excludedDomains,host];c.siteScopeConfig.excludedDomains=c.excludedDomains;break;
  }
  case 'presetSave':{
   if(r.originalName!==undefined){const index=c.locationPresets.findIndex(p=>p.name===r.originalName);if(index<0)throw Error('预设已不存在');c.locationPresets[index]=r.preset;}
   else c.locationPresets.push(r.preset);break;
  }
  case 'presetDelete':{if(r.confirmed!==true)throw Error('删除需确认');c.locationPresets=c.locationPresets.filter(p=>p.name!==r.name);break;}
  case 'presetApply':{
   const p=c.locationPresets.find(p=>p.name===r.name);if(!p)throw Error('预设不存在');
   applyRegionPlan(c,p);break;
  }
  case 'autoLocation':c.manualLocationConfig.enabled=false;c.timezoneConfig={...c.timezoneConfig,mode:'auto'};break;
  default:throw Error('未知操作');
 }
 return commitConfiguration(c,r.revision,{applyOpenTabs:r.applyOpenTabs===true});
}
