import { validPrecision } from './background/precision.js';
import { EnvironmentStore, getSiteScopeConfig } from './background/environment-store.js';
import { applyWebRtcSettings, normalizeWebRtcConfig } from './background/webrtc.js';
import { DEFAULT_WEBRTC_CONFIG, getExtensionEnabled } from './background/platform.js';
import { initializePromise } from './background/lifecycle.js';
import { applicationRow, beginApplication, failApplicationReport, getApplicationReport, putApplicationRow, runApplication } from './application.js';
import { applyWorkerControl } from './background/workers.js';
import { advanceGeoGeneration } from './background/location.js';
import { advanceReloadGeneration, pendingNativeReloadTabs, reloadTabIfCommitted, requestSpoofReload } from './background/site-navigation.js';
import { notifyAllTimezoneTabs } from './timezone-runtime.js';
import { attachedTabIds } from './background/sessions.js';
import { fallbackSpoofTabs, refreshFallbacks } from './background/fallback.js';
import { isAttachableUrl, isUrlInSiteScope } from './background/environment.js';

export { WORKER_RISK, applyConfirmedWebRtc, applyPendingConfiguration, applyRegionPlan, booleanValue, commitConfiguration, exportConfiguration, isConfigReloadDeferred, normalizeWorkerConfig, preserveLegacyLocationSource, previewConfigurationImport, queueConfiguration, readConfiguration };

// Versioned portable document: configuration only. No runtime identifiers or observations.
const CONFIG_KEYS = ['languageConfig','timezoneConfig','manualLocationConfig','siteScopeConfig','excludedDomains','webRtcConfig','locationPresets','workerConfig'];
const WORKER_RISK = '独立Worker接管（高级，含SharedWorker）：扫描前首读可能原生，终止后可能无法自动释放；API扫描类型也包含其他独立Worker，不能精确限定SharedWorker。默认不承诺SharedWorker的navigator语言覆盖。旧版本残留连接升级后不能保证自动释放。';
function normalizeWorkerConfig(value){return {sharedWorkerEnabled:value?.sharedWorkerEnabled===true};}
function configError(message) { throw Error('配置无效：'+message); }
function exactObject(value, keys, name) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!keys.includes(k)) || keys.some(k=>!Object.hasOwn(value,k))) configError(name+' 字段不完整或含未知字段');
}
function booleanValue(v) { if(typeof v!=='boolean')configError('需要布尔值'); }
function stringValue(v,max=256) {if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v))configError('字符串类型、长度或控制字符');}
function validTimezone(v,required=true) {
 stringValue(v,100);if(!v&&!required)return;
 if(!v)configError('时区不能为空');try{new Intl.DateTimeFormat('en',{timeZone:v});}catch{configError('时区不存在');}
}
function validCoordinate(v,max) {if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>max)configError('坐标必须为有效数值');}
function stringList(v,max=200) {if(!Array.isArray(v)||v.length>max)configError('列表无效');v.forEach(x=>stringValue(x));}
function domainList(v) {
 stringList(v);for(const d of v) {if(!d||d!==d.toLowerCase()||d.length>253||!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(d)||d.split('.').some(x=>x.length>63))configError('域名应为小写纯主机名，无协议、路径或通配符');}
 if(new Set(v).size!==v.length)configError('重复域名');
}
function validateRegionLanguage(l){
 exactObject(l,['enabled','language','languages','acceptLanguage'],'语言');booleanValue(l.enabled);stringValue(l.language);stringList(l.languages,20);stringValue(l.acceptLanguage,512);
 try {if(!l.language||!l.languages.length||l.languages[0]!==l.language)throw Error();[l.language,...l.languages].forEach(v=>{if(!Intl.getCanonicalLocales(v).length)throw Error();});}catch{configError('语言标签或首选语言无效');}
 if(!/^[A-Za-z0-9*,-]+(?:;q=(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?))?(?:,[A-Za-z0-9*-]+(?:;q=(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?))?)*$/.test(l.acceptLanguage))configError('Accept-Language 无效');
}
function regionSchema(config){
 if(config?.manualLocationConfig&&Object.hasOwn(config.manualLocationConfig,'precision'))return 7;
 return Array.isArray(config?.locationPresets)&&config.locationPresets.some(p=>p&&Object.hasOwn(p,'plan'))?6:5;
}
function validatePreset(p,version,names){
 const extended=version>=6&&p&&Object.hasOwn(p,'plan');
 const keys=['name','latitude','longitude','timezone'];
 if(extended)keys.push('plan');
 exactObject(p,keys,'地区方案');
 stringValue(p.name,60);
 if(!p.name.trim()||p.name!==p.name.trim()||names.has(p.name))configError('预设名称为空或重复（重名需编辑）');
 names.add(p.name);
 if(extended){
  exactObject(p.plan,['location','timezone','language'],'方案选项');
  for(const part of [p.plan.location,p.plan.timezone])if(!['fixed','auto','keep'].includes(part))configError('方案模式无效');
  if(p.plan.language!==null)validateRegionLanguage(p.plan.language);
  if(p.plan.location==='keep'&&p.plan.timezone==='keep'&&p.plan.language===null)configError('请至少选择一个要切换的项目');
 }
 if(!extended||p.plan.location==='fixed'){validCoordinate(p.latitude,90);validCoordinate(p.longitude,180);}
 else if(p.latitude!==null||p.longitude!==null)configError('未指定位置时请清空坐标');
 if(!extended||p.plan.timezone==='fixed')validTimezone(p.timezone);
 else if(p.timezone!=='')configError('未指定时区时请清空时区');
}
function applyRegionPlan(c,p){
 validatePreset(p,6,new Set());
 const plan=p.plan||{location:'fixed',timezone:'fixed',language:null};
 if(plan.location==='fixed')c.manualLocationConfig={...c.manualLocationConfig,enabled:true,latitude:p.latitude,longitude:p.longitude};
 if(plan.location==='auto')c.manualLocationConfig.enabled=false;
 if(plan.timezone==='fixed')c.timezoneConfig={...c.timezoneConfig,enabled:true,mode:'manual',timezone:p.timezone};
 if(plan.timezone==='auto')c.timezoneConfig={...c.timezoneConfig,enabled:true,mode:'auto'};
 if(plan.language)c.languageConfig=plan.language.enabled?JSON.parse(JSON.stringify(plan.language)):{...c.languageConfig,enabled:false};
}
function validateConfigurationDocument(doc) {
 exactObject(doc,['format','schemaVersion','config'],'文档');if(doc.format!=='ip-geolocation'||![2,3,4,5,6,7].includes(doc.schemaVersion))configError('不支持的格式或版本');
 const keys=doc.schemaVersion>=4?CONFIG_KEYS:CONFIG_KEYS.filter(k=>k!=='workerConfig');
 const legacy=doc.schemaVersion===2;exactObject(doc.config,legacy?[...keys,'proxyConfig']:keys,'配置');
 const c=JSON.parse(JSON.stringify(doc.config));if(legacy){
  // Validate the exact retired v2 field before discarding it. No legacy escape hatch.
  const p=c.proxyConfig;exactObject(p,['enabled','scheme','host','port','bypassList'],'旧版代理');booleanValue(p.enabled);if(!['http','https','socks4','socks5'].includes(p.scheme))configError('旧版代理协议');stringValue(p.host);if(!p.host||/[\s/@?#\\]/.test(p.host))configError('旧版代理主机');if(!Number.isInteger(p.port)||p.port<1||p.port>65535)configError('旧版代理端口');stringList(p.bypassList);delete c.proxyConfig;
 }
 if(doc.schemaVersion<4)c.workerConfig={sharedWorkerEnabled:false};
 exactObject(c.workerConfig,['sharedWorkerEnabled'],'独立Worker');booleanValue(c.workerConfig.sharedWorkerEnabled);
 validateRegionLanguage(c.languageConfig);
 const t=c.timezoneConfig;exactObject(t,doc.schemaVersion>=5?['enabled','mode','timezone','nativeEnhancement']:['enabled','mode','timezone'],'时区');if(doc.schemaVersion<5)t.nativeEnhancement=false;booleanValue(t.enabled);booleanValue(t.nativeEnhancement);if(!['auto','manual'].includes(t.mode))configError('时区模式');validTimezone(t.timezone,t.mode==='manual');
 const m=c.manualLocationConfig;exactObject(m,doc.schemaVersion===7?['enabled','latitude','longitude','precision']:['enabled','latitude','longitude'],'位置');
 if(doc.schemaVersion===7&&!validPrecision(m.precision))configError('请检查定位精度（1–10000 米，下限不能超过上限）和浮动半径（50–10000 米）');
 booleanValue(m.enabled);
 if(m.enabled||m.latitude!==null||m.longitude!==null){validCoordinate(m.latitude,90);validCoordinate(m.longitude,180);}
 const s=c.siteScopeConfig;exactObject(s,['mode','domains','excludedDomains'],'生效范围');if(!['all','custom'].includes(s.mode))configError('范围模式');domainList(s.domains);domainList(s.excludedDomains);domainList(c.excludedDomains);
 if(JSON.stringify(s.excludedDomains)!==JSON.stringify(c.excludedDomains))configError('排除列表不一致');
 exactObject(c.webRtcConfig,['globalMode'],'WebRTC');if(!['strict','compatible','off'].includes(c.webRtcConfig.globalMode))configError('WebRTC 模式');
 if(!Array.isArray(c.locationPresets)||c.locationPresets.length>100)configError('最多100个预设');const names=new Set();
 if(doc.schemaVersion===6&&regionSchema(c)!==6)configError('版本 6 需要包含扩展地区方案');
 for(const preset of c.locationPresets)validatePreset(preset,doc.schemaVersion,names);
 return JSON.parse(JSON.stringify(c));
}
async function readConfiguration(includeRuntime = false) {
 const keys = [...CONFIG_KEYS,'configRevision','pendingApplication','webRtcApplication','workerApplication'];
 if (includeRuntime) keys.push('extensionEnabled','lastLocation','lastIPLocation','geoStatus');
 const data = await chrome.storage.local.get(keys);
 const {revision,enabled,languageConfig,timezoneConfig,manualLocationConfig,siteScopeConfig,excludedDomains} = EnvironmentStore.decode(data);
 return {
  revision,
  pendingApplication:data.pendingApplication || null,
  workerApplication:data.workerApplication || null,
  webRtcApplication:data.webRtcApplication || null,
  ...(includeRuntime ? {enabled,lastLocation:data.lastLocation,lastIPLocation:data.lastIPLocation,geoStatus:data.geoStatus} : {}),
  config:{
   languageConfig, timezoneConfig, manualLocationConfig, siteScopeConfig, excludedDomains,
   webRtcConfig:normalizeWebRtcConfig(data.webRtcConfig || DEFAULT_WEBRTC_CONFIG),
   locationPresets:data.locationPresets || [],
   workerConfig:normalizeWorkerConfig(data.workerConfig)
  }
 };
}
async function exportConfiguration(){const {config}=await readConfiguration();return {format:'ip-geolocation',schemaVersion:regionSchema(config),config};}
let configurationQueue=Promise.resolve();
function queueConfiguration(task){const next=configurationQueue.catch(()=>{}).then(task);configurationQueue=next.catch(()=>{});return next;}
async function previewConfigurationImport(text){
 if(typeof text!=='string'||text.length>1500000)configError('文件过大');
 let doc;try{doc=JSON.parse(text);}catch{configError('JSON 解析失败');}
 const config=validateConfigurationDocument(doc);const current=await readConfiguration();
 return {config,warnings:[...(doc.schemaVersion===2?['浏览器代理已退役，该字段忽略，不会应用']:[]),WORKER_RISK],revision:current.revision,changes:CONFIG_KEYS.filter(k=>JSON.stringify(config[k])!==JSON.stringify(current.config[k]))};
}
async function preserveLegacyLocationSource(){
 const d=await chrome.storage.local.get(['lastLocation','lastIPLocation','geoStatus','manualLocationConfig']);
 if(d.lastLocation&&!d.lastIPLocation&&!d.geoStatus)await chrome.storage.local.set({geoStatus:{source:d.manualLocationConfig?.enabled===true?'legacy-manual':'unknown',stale:true,error:'IP_LOCATION_UNCONFIRMED'}});
}
function commitConfiguration(config,expectedRevision,options={}){
 // Clone before joining queue so caller cannot mutate a pending write.
 const valid=validateConfigurationDocument({format:'ip-geolocation',schemaVersion:regionSchema(config),config});
 return queueConfiguration(async()=>{
  await initializePromise;
  const current=await readConfiguration();
  if(!Number.isInteger(expectedRevision)||current.revision!==expectedRevision)throw Error('配置冲突：请重载最新配置后重新确认');
  await preserveLegacyLocationSource();
  if(options.webRtcConfirmed!==true){valid.webRtcConfig=current.config.webRtcConfig;}
  if(valid.workerConfig.sharedWorkerEnabled&&!current.config.workerConfig.sharedWorkerEnabled&&options.workerConfirmed!==true)valid.workerConfig=current.config.workerConfig;
  const changed=CONFIG_KEYS.filter(k=>JSON.stringify(valid[k])!==JSON.stringify(current.config[k]));
  if(!changed.length){const report=await beginApplication('commit',current.revision);try{if(options.workerConfirmed===true&&current.workerApplication?.state==='error')await applyWorkerControl(current.config.workerConfig,current.revision);if(options.webRtcConfirmed===true&&(options.retryWebRtc===true||['error','blocked'].includes(current.webRtcApplication?.state)))await applyConfirmedWebRtc(current.revision);return options.applyOpenTabs===true?applySavedConfiguration(current,'commit',report):readConfiguration();}catch(error){await failApplicationReport(report,'RUNTIME_APPLY_FAILED');throw error;}}
  const affectsPages=changed.some(k=>!['locationPresets','webRtcConfig','workerConfig'].includes(k));
  // Explicit application is a consumer, not a property of the configuration diff.
  const applyPages=affectsPages||options.applyOpenTabs===true;
  if(changed.some(k=>['manualLocationConfig','timezoneConfig'].includes(k)))advanceGeoGeneration();
  if(affectsPages)advanceReloadGeneration();
  const revision=current.revision+1;
  if(applyPages)await rememberApplicationTabs();
  await chrome.storage.local.set({...valid,configRevision:revision,pendingApplication:applyPages?{revision,state:'saved',reason:'页面缓存与JS兜底需后续导航或主动应用'}:current.pendingApplication});
  await notifyAllTimezoneTabs();
  if(affectsPages)await refreshFallbacks();
  let report;
  try {
   report=await beginApplication('commit',revision);
   if(changed.includes('workerConfig'))await applyWorkerControl(valid.workerConfig,revision);
   if(changed.includes('webRtcConfig'))await applyConfirmedWebRtc(revision);
   if(applyPages&&await getExtensionEnabled()){
    // New requests and engine values follow saved configuration immediately. Cached JS
    // cannot be undone without navigation; advertise that boundary, never auto reload.
    await runApplication('commit',revision,{reload:options.applyOpenTabs===true,report});
   }else if(applyPages){
    for(const tab of await chrome.tabs.query({}))if(Number.isInteger(tab.id))await putApplicationRow(report.id,applicationRow(tab,'excluded','EXTENSION_DISABLED'));
   }
  }catch(error){
   return rejectApplication(error, report, revision, !applyPages ? current : null);
  }
  return readConfiguration();
 });
}
async function rememberApplicationTabs(){
 const saved=await chrome.storage.session.get('pendingConfigTabs');
 const entries=new Map(saved.pendingConfigTabs||[]);
 const tabs=await chrome.tabs.query({});
 for(const tab of tabs)if(attachedTabIds.has(tab.id)||fallbackSpoofTabs.has(tab.id))entries.set(tab.id,tab.pendingUrl||tab.url);
 await chrome.storage.session.set({pendingConfigTabs:[...entries],configNoAutoReloadTabs:tabs.filter(t=>isAttachableUrl(t.url)).map(t=>[t.id,t.pendingUrl||t.url])});
}
async function isConfigReloadDeferred(tabId,url){
 const d=await chrome.storage.session.get('configNoAutoReloadTabs');
 return new Map(d.configNoAutoReloadTabs||[]).get(tabId)===url;
}
async function refreshFallbackPages(){
 const saved=await chrome.storage.session.get('pendingConfigTabs');
 const entries=new Map([...(saved.pendingConfigTabs||[]),...fallbackSpoofTabs]);
 const failures=[];
 for(const [tabId,url] of entries){
  let tab;
  try{tab=await chrome.tabs.get(tabId);}catch(error){if(!/no tab|not found|closed/i.test(error.message)){failures.push(error);continue;}entries.delete(tabId);continue;}
  if((tab.pendingUrl||tab.url)!==url){entries.delete(tabId);continue;}
  const scope=await getSiteScopeConfig();
  try {
   let done=true;
   if(isUrlInSiteScope(url,scope)) {if(fallbackSpoofTabs.has(tabId))done=await requestSpoofReload(tabId,url);}
   else done=await reloadTabIfCommitted(tabId,url,{native:true,onDeferred:()=>pendingNativeReloadTabs.set(tabId,url)});
   if(done)entries.delete(tabId);
  }catch(error){failures.push(error);}
 }
 await chrome.storage.session.set({pendingConfigTabs:[...entries],configNoAutoReloadTabs:[]});
 if(failures.length)throw Error('页面恢复刷新失败；保留原地址重试意图');
}
function applyPendingConfiguration(expectedRevision){return queueConfiguration(async()=>{
 const c=await readConfiguration();if(c.revision!==expectedRevision)throw Error('配置冲突：请重载');
 return applySavedConfiguration(c);
});}
// Called only inside configurationQueue; never enqueue recursively.
async function applySavedConfiguration(c,action='applyPending',report=null){
 if(!await getExtensionEnabled())throw Error('扩展未启用');
 try {
  report=report||await beginApplication(action,c.revision);
  await applyConfirmedWebRtc(c.revision);
  await runApplication(action,c.revision,{reload:true,report});
  return {...await readConfiguration(),applicationReport:await getApplicationReport()};
 } catch(error) {
  return rejectApplication(error, report, c.revision);
 }
}

async function applyConfirmedWebRtc(revision){
 try {
  const {blocked,control,effectivePolicy}=await applyWebRtcSettings();
  const enabled=await getExtensionEnabled();
  const state=!enabled?'inactive':blocked?'blocked':'applied';
  const reason=blocked
    ? (control.levelOfControl==='controlled_by_other_extensions'?'其他扩展正在管理，未接管':'浏览器限制了修改，未接管')
    : effectivePolicy?'已核实本扩展的策略生效':'本扩展已交还控制权';
  await chrome.storage.local.set({webRtcApplication:{revision,state,reason}});
 }
 catch{await chrome.storage.local.set({webRtcApplication:{revision,state:'error',reason:'WEBRTC_APPLY_FAILED：浏览器权限或策略拒绝，请确认授权后重试'}});throw Object.assign(Error('WebRTC 已保存，但浏览器全局应用失败；请在本区确认并重试'),{webRtcFailure:true,saved:true,revision});}
}

// A settled report already identifies which pages could not be applied.
// Preserve a hard browser restriction instead of replacing it with a generic retry.
async function rejectApplication(error, report, revision, settingsOnly = null) {
 if (error.saved && report && error.applicationReport?.id === report.id &&
     error.pendingApplication?.reason === 'BROWSER_TRUST_RESTRICTED') throw error;
 let reportFailed = !report;
 if (report) {
  try { await failApplicationReport(report,'RUNTIME_APPLY_FAILED'); }
  catch { reportFailed=true; }
 }
 if (settingsOnly && (error.webRtcFailure || error.workerFailure)) {
  throw Object.assign(error,{saved:true,revision,pendingApplication:settingsOnly.pendingApplication});
 }
 const pendingApplication={revision,state:'error',reason:'RUNTIME_APPLY_FAILED'};
 await chrome.storage.local.set({pendingApplication});
 throw Object.assign(Error(reportFailed?'已保存，但应用结果记录失败；请重试':'已保存，但运行态应用失败；请主动应用重试'),{saved:true,revision,pendingApplication});
}
