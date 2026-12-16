import { isAttachableUrl } from './background/environment.js';
import { EnvironmentStore } from './background/environment-store.js';
import { fallbackSpoofTabs } from './background/fallback.js';
import { pendingNativeReloadTabs, pendingSpoofReloadTabs, reloadPendingTabs, reloadTabIfCommitted, requestSpoofReload, setTabBlocked } from './background/site-navigation.js';
import { ensureDebuggerAttached, setDebuggerState } from './background/sessions.js';
import { reconcileTabEnvironment } from './background/reconcile.js';
import { notifyTimezoneTab } from './timezone-runtime.js';
import { browserTrustRestriction } from './background/native-commands.js';
import { queueConfiguration, readConfiguration } from './configuration.js';
import { syncLanguageHeaderRulesFromStorage } from './background/language-rules.js';
import { getExtensionEnabled } from './background/platform.js';
import { checkedTarget } from './diagnostics.js';
import { getEnvironmentStatus } from './background/session-status.js';

export { applicationRow, beginApplication, expireApplicationTarget, failApplicationReport, getApplicationReport, noteApplicationReload, noteAttachmentCleanup, putApplicationRow, repairApplication, retryApplication, runApplication, settleApplication };

// Only the latest explicit action; session storage is not a browsing-history log.
let applicationQueue=Promise.resolve();
let applicationSequence=0;
function queueApplication(task){const next=applicationQueue.catch(()=>{}).then(task);applicationQueue=next.catch(()=>{});return next;}
async function getApplicationReport(){await applicationQueue;return (await chrome.storage.session.get('applicationReport')).applicationReport||null;}
function applicationCounts(rows){const counts={};for(const row of rows)counts[row.status]=(counts[row.status]||0)+1;return counts;}
function beginApplication(action,revision,rows=[],options={}){return queueApplication(async()=>{
 const report={id:`${Date.now()}-${++applicationSequence}-${Math.random().toString(36).slice(2)}`,revision,action,coversAllTabs:options.coversAllTabs??['commit','applyPending'].includes(action),previousPending:options.previousPending||null,createdAt:new Date().toISOString(),rows,counts:applicationCounts(rows)};
 await chrome.storage.session.set({applicationReport:report});return report;
});}
function putApplicationRow(id,row){return queueApplication(async()=>{
 const {applicationReport:report}=await chrome.storage.session.get('applicationReport');if(!report||report.id!==id)return;
 const index=report.rows.findIndex(r=>r.tabId===row.tabId);if(index<0)report.rows.push(row);else report.rows[index]=row;
 report.counts=applicationCounts(report.rows);await chrome.storage.session.set({applicationReport:report});
});}
function applicationRow(tab,status,reason,retryable=false,extra={}){return {tabId:tab.id,url:tab.pendingUrl||tab.url||'',...(tab.title?{title:tab.title}:{}),status,reason,retryable,...extra};}
async function applyApplicationTab(tab,{reload=false,force=false,headersReady=false}={}){
 const url=tab.pendingUrl||tab.url||'';
 let live;try{live=await chrome.tabs.get(tab.id);}catch(error){if(/no tab|not found|closed/i.test(error.message))return applicationRow(tab,'stale','TAB_CLOSED');throw error;}
 if((live.pendingUrl||live.url)!==url)return applicationRow(tab,'stale','URL_CHANGED');
 if(!isAttachableUrl(url))return applicationRow(tab,'unsupported','UNSUPPORTED_SCHEME');
 const {snapshot,inScope}=await EnvironmentStore.forUrl(url);
 if(!snapshot.enabled)return applicationRow(tab,'excluded','EXTENSION_DISABLED');
 const entries=new Map((await chrome.storage.session.get('pendingConfigTabs')).pendingConfigTabs||[]);
 if(fallbackSpoofTabs.has(tab.id)&&!entries.has(tab.id))entries.set(tab.id,fallbackSpoofTabs.get(tab.id));
 const native=!inScope;
 let state;
 if(force)await setTabBlocked(tab.id,false); // Only explicit repair/retry releases the user gate.
 if(!native)state=await ensureDebuggerAttached(tab.id,{url,siteScope:snapshot.siteScopeConfig,reloadOnAttach:false,force});
 else state=await reconcileTabEnvironment(tab.id,url,{siteScope:snapshot.siteScopeConfig,skipHeaderSync:headersReady,reloadOnAttach:false,reloadOnDetach:false});
 if(state.status==='stale')return applicationRow(tab,'stale','SUPERSEDED');
 await notifyTimezoneTab(tab.id);
 if(state.status==='error'||state.failures?.length){const restriction=browserTrustRestriction(state);setDebuggerState(tab.id,'error',state.message||'CDP_APPLY_FAILED',state.failures||[]);return applicationRow(tab,'failed',restriction.only?'BROWSER_TRUST_RESTRICTED':'CDP_APPLY_FAILED',!restriction.only,{native});}
 if(state.status==='blocked')return applicationRow(tab,'blocked','USER_OR_DEVTOOLS_BLOCKED',true);
 const fallback=!native&&fallbackSpoofTabs.has(tab.id);
 if(!native&&state.status!=='attached'&&!fallback)return applicationRow(tab,'unsupported','DEBUGGER_ACCESS_RESTRICTED',true);
 if(native&&entries.get(tab.id)!==url)return applicationRow(tab,'excluded','OUT_OF_SCOPE');
 if(!reload)return applicationRow(tab,fallback?'fallback':native?'excluded':'synced',fallback?'JS_FALLBACK_ONLY':native?'NATIVE_RESTORE_PENDING':'ENGINE_SYNCED_NO_RELOAD',fallback,{native,timezone:state.timezoneRuntime||{mode:'unmeasured',firstReadProtected:false}});
 let reloaded;
 try{reloaded=native?await reloadTabIfCommitted(tab.id,url,{native:true,onDeferred:()=>pendingNativeReloadTabs.set(tab.id,url)}):await requestSpoofReload(tab.id,url);}
 catch(error){return applicationRow(tab,'failed','RELOAD_FAILED',true,{native});}
 const deferred=(native?pendingNativeReloadTabs:pendingSpoofReloadTabs).get(tab.id)===url;
 if(reloaded||(!deferred&&reloadPendingTabs.has(tab.id))){
  entries.delete(tab.id);await chrome.storage.session.set({pendingConfigTabs:[...entries]});
  return applicationRow(tab,fallback?'fallback':'reload-requested',fallback?'JS_FALLBACK_RELOAD_REQUESTED':native?'NATIVE_RESTORE_RELOAD_REQUESTED':'RELOAD_REQUESTED',fallback,{native,reloadRequested:true});
 }
 return applicationRow(tab,deferred?'deferred':'stale',deferred?'WAITING_FOR_COMMITTED_DOCUMENT':'TARGET_CHANGED',false,{native});
}
async function settleApplication(report,{clearPending=true,throwFailures=true}={}){
 const latest=await getApplicationReport();if(latest?.id!==report.id)return;
 const c=await readConfiguration();if(c.revision!==report.revision)return;
 const failed=latest.rows.some(r=>r.status==='failed');
 // Deferred guards already own their exact-URL intent; preserve the legacy pending contract.
 const waiting=latest.rows.some(r=>r.status==='blocked');
 const trustOnly=failed&&!waiting&&latest.rows.filter(r=>r.status==='failed').every(r=>r.reason==='BROWSER_TRUST_RESTRICTED');
 let pendingApplication=c.pendingApplication;
 if(failed||waiting)pendingApplication={revision:c.revision,state:failed?'error':'deferred',reason:failed?(trustOnly?'BROWSER_TRUST_RESTRICTED':'RUNTIME_APPLY_FAILED'):'PAGE_APPLICATION_DEFERRED'};
 else if(clearPending){
  if(!latest.coversAllTabs)pendingApplication=latest.previousPending||null;
  else {
   const entries=new Map((await chrome.storage.session.get('pendingConfigTabs')).pendingConfigTabs||[]);
   const tabs=await chrome.tabs.query({});
   // Traversing all pages to synchronize engines is not permission to consume
   // their cached-document intent. Deferred reload guards still own their work.
   const unconsumed=tabs.some(tab=>{const url=tab.pendingUrl||tab.url;return entries.get(tab.id)===url&&pendingSpoofReloadTabs.get(tab.id)!==url&&pendingNativeReloadTabs.get(tab.id)!==url;});
   pendingApplication=unconsumed?{revision:c.revision,state:'saved',reason:'页面缓存与JS兜底需后续导航或主动应用'}:null;
  }
 }
 await chrome.storage.local.set({pendingApplication});
 if(failed&&throwFailures)throw Object.assign(Error(trustOnly?'已保存，但浏览器禁止所需原生覆盖；重复应用无法解除，请调整配置或使用支持的浏览器':'已保存，但部分页面运行态应用失败；请按页重试'),{saved:true,revision:c.revision,pendingApplication,applicationReport:latest});
}
async function runApplication(action,revision,{reload=false,clearPending=reload,report=null}={}){
 report=report||await beginApplication(action,revision);
 const tabs=await chrome.tabs.query({});
 await syncLanguageHeaderRulesFromStorage();
 const entries=new Map((await chrome.storage.session.get('pendingConfigTabs')).pendingConfigTabs||[]);
 const openTabs=new Map(tabs.map(tab=>[tab.id,tab.pendingUrl||tab.url]));
 for(const [tabId,url] of entries){
  if(!openTabs.has(tabId))await putApplicationRow(report.id,applicationRow({id:tabId,url},'stale','TAB_CLOSED'));
  if(openTabs.get(tabId)!==url)entries.delete(tabId);
 }
 await chrome.storage.session.set({pendingConfigTabs:[...entries],...(reload?{configNoAutoReloadTabs:[]}:{})});
 for(const tab of tabs){if(!Number.isInteger(tab.id))continue;
  let row;try{row=await applyApplicationTab(tab,{reload,headersReady:true});}catch(error){row=applicationRow(tab,'failed','RUNTIME_API_FAILED',true);}
  await putApplicationRow(report.id,row);
 }
 await settleApplication(report,{clearPending});return getApplicationReport();
}

async function failApplicationReport(report,reason){
 await queueApplication(async()=>{
  const latest=(await chrome.storage.session.get('applicationReport')).applicationReport;if(latest?.id!==report.id)return;
  latest.globalError=reason;await chrome.storage.session.set({applicationReport:latest});
 });
 const latest=await getApplicationReport();
 if(latest?.id===report.id&&!latest.rows.length)for(const tab of await chrome.tabs.query({}))if(Number.isInteger(tab.id))await putApplicationRow(report.id,applicationRow(tab,'failed',reason,false));
}
async function noteAttachmentCleanup(tabId){
 const report=await getApplicationReport();const row=report?.rows.find(r=>r.tabId===tabId&&r.reason==='WAITING_FOR_OLD_ATTACHMENT_CLEANUP');
 if(report?.action==='disable'&&row&&!await getExtensionEnabled())await putApplicationRow(report.id,{...row,status:'excluded',reason:'EXTENSION_DISABLED',retryable:false});
}

async function noteApplicationReload(tabId,url,status,reason){
 const report=await getApplicationReport();const row=report?.rows.find(r=>r.tabId===tabId&&r.url===url&&r.status==='deferred');
 if(!row||(await readConfiguration()).revision!==report.revision)return;
 await putApplicationRow(report.id,{...row,status,reason,retryable:status==='failed',reloadRequested:status==='reload-requested'});
 if(status==='reload-requested'){
  const entries=new Map((await chrome.storage.session.get('pendingConfigTabs')).pendingConfigTabs||[]);if(entries.get(tabId)===url){entries.delete(tabId);await chrome.storage.session.set({pendingConfigTabs:[...entries]});}
 }
 await settleApplication(report,{throwFailures:false});
}
async function expireApplicationTarget(tabId,url){
 const report=await getApplicationReport();const row=report?.rows.find(r=>r.tabId===tabId);
 if(row&&(!url||row.url!==url)){await putApplicationRow(report.id,{...row,status:'stale',reason:url?'URL_CHANGED':'TAB_CLOSED',retryable:false});await settleApplication(report,{throwFailures:false,clearPending:false});}
 const entries=new Map((await chrome.storage.session.get('pendingConfigTabs')).pendingConfigTabs||[]);
 if(entries.has(tabId)&&(!url||entries.get(tabId)!==url)){entries.delete(tabId);await chrome.storage.session.set({pendingConfigTabs:[...entries]});}
}
async function repairApplication(r){return queueConfiguration(async()=>{
 const tab=await checkedTarget(r.tabId,r.url);if(!await getExtensionEnabled())throw Error('扩展未启用');
 const c=await readConfiguration(),report=await beginApplication('repair',c.revision,[],{previousPending:c.pendingApplication});
 let row;try{row=await applyApplicationTab(tab,{reload:true,force:true});}catch(error){row=applicationRow(tab,'failed','RUNTIME_API_FAILED',true);}
 await putApplicationRow(report.id,row);await settleApplication(report,{clearPending:false,throwFailures:false});
 return {...await readConfiguration(),state:await getEnvironmentStatus(tab.id),applicationReport:await getApplicationReport()};
});}

function retryApplication(r){return queueConfiguration(async()=>{
 const c=await readConfiguration(),old=await getApplicationReport();
 const row=old?.rows.find(row=>row.tabId===r.tabId&&row.url===r.url);
 if(!Number.isInteger(r.revision)||c.revision!==r.revision||old?.revision!==r.revision||old?.id!==r.reportId||!row?.retryable)throw Error('应用结果已过期或目标不可重试；请重新查看');
 let tab;try{tab=await chrome.tabs.get(r.tabId);}catch(error){await putApplicationRow(old.id,{...row,status:'stale',reason:'TAB_CLOSED',retryable:false});throw Error('目标页面已关闭，拒绝过期重试');}
 if((tab.pendingUrl||tab.url)!==r.url){await putApplicationRow(old.id,{...row,status:'stale',reason:'URL_CHANGED',retryable:false});throw Error('目标地址已改变，拒绝过期重试');}
 if(!await getExtensionEnabled())throw Error('扩展未启用');
 const report=await beginApplication('retry',c.revision,old.rows,{coversAllTabs:old.coversAllTabs===true,previousPending:old.previousPending});
 let result;try{result=await applyApplicationTab(tab,{reload:true,force:true});}catch(error){result=applicationRow(tab,'failed','RUNTIME_API_FAILED',true);}
 await putApplicationRow(report.id,result);await settleApplication(report);
 return {...await readConfiguration(),applicationReport:await getApplicationReport()};
});}
