import { workerCounts } from './background/workers.js';
import { timezoneCounts } from './timezone-runtime.js';
import { sessionCounts } from './background/sessions.js';
import { childCounts } from './background/child-sessions.js';
import { navigationCounts } from './background/site-navigation.js';
import { isAttachableUrl } from './background/environment.js';
import { EnvironmentStore } from './background/environment-store.js';
import { getApplicationReport } from './application.js';
import { getWorkerCleanupState, readWorkerControl } from './background/workers.js';

export { checkedTarget, clearDiagnostics, diagnosticReport, diagnosticSnapshot, recordDiagnostic, runSelfCheck };

// Serialized into MAIN world. No closure references and no permission prompt on ordinary checks.
async function selfCheckMainWorld(includeGeolocation=false,timeoutMs=7000){
 const actual={url:location.href,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,locale:Intl.DateTimeFormat().resolvedOptions().locale,timezoneOffset:new Date().getTimezoneOffset(),language:navigator.language,languages:Array.from(navigator.languages||[]),geolocation:{status:'not-tested'}};
 if(includeGeolocation){
  actual.geolocation=await new Promise(resolve=>{
   let done=false;let timer;const finish=value=>{if(done)return;done=true;clearTimeout(timer);resolve(value);};
   timer=setTimeout(()=>finish({status:'timeout'}),timeoutMs+250);
   if(!navigator.geolocation){finish({status:'unavailable'});return;}
   try{navigator.geolocation.getCurrentPosition(p=>finish({status:'success',latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy}),e=>finish({status:e.code===1?'denied':e.code===3?'timeout':'unavailable'}),{timeout:timeoutMs,maximumAge:0,enableHighAccuracy:false});}catch{finish({status:'unavailable'});}
  });
 }
 return actual;
}
async function checkedTarget(tabId,expectedUrl){
 if(!Number.isInteger(tabId))throw Error('请选择待检测的 http(s) 标签页');
 const tab=await chrome.tabs.get(tabId);
 if(!isAttachableUrl(tab.url))throw Error('仅支持 http(s) 页面');
 if(tab.status!=='complete'||(tab.pendingUrl&&tab.pendingUrl!==tab.url)||expectedUrl&&expectedUrl!==tab.url)throw Error('页面正在导航或地址已变更，请重新选择');
 return tab;
}
// Fallback identity facts only, not an offset table. IANA tzdb 2025b backward
// (public domain): Link Asia/Kolkata Asia/Calcutta; Link Etc/UTC UTC.
// https://data.iana.org/time-zones/tzdb-2025b/backward and /LICENSE
// Do not import all backward links: merged cross-country zones can remain
// distinct ECMA-402 primary identifiers. Native Temporal is authoritative.
function compareDiagnosticTimezones(actual,configured){
 if(typeof actual!=='string'||typeof configured!=='string'||!actual||!configured)return {equivalent:null,method:'unavailable'};
 if(typeof globalThis.Temporal?.ZonedDateTime==='function'){
  try{
   // Same instant + ISO calendar isolates TimeZoneEquals, not offset equality.
   const a=new Temporal.ZonedDateTime(0n,actual),b=new Temporal.ZonedDateTime(0n,configured);
   return {equivalent:a.equals(b),method:'temporal-timezone-equals'};
  }catch{/* Invalid/unsupported in this engine: use conservative fallback. */}
 }
 try{
  const a=new Intl.DateTimeFormat('en',{timeZone:actual}).resolvedOptions().timeZone;
  const b=new Intl.DateTimeFormat('en',{timeZone:configured}).resolvedOptions().timeZone;
  if(actual.toLowerCase()===configured.toLowerCase())return {equivalent:true,method:'identifier'};
  const identity=id=>({ 'asia/calcutta':'asia/kolkata','asia/kolkata':'asia/kolkata','utc':'utc','etc/utc':'utc' }[id.toLowerCase()]||id.toLowerCase());
  if(identity(actual)===identity(configured))return {equivalent:true,method:'iana-2025b-link'};
  // Equality can confirm old-engine canonicalization; inequality cannot rule
  // out aliases, because modern Intl intentionally preserves supplied aliases.
  if(a.toLowerCase()===b.toLowerCase())return {equivalent:true,method:'intl-resolved-identifier'};
  const primary=new Set(typeof Intl.supportedValuesOf==='function'?Intl.supportedValuesOf('timeZone').map(identity):[]);
  primary.add('utc');
  if(primary.has(identity(a))&&primary.has(identity(b)))return {equivalent:false,method:'intl-distinct-primary-identifiers'};
  return {equivalent:null,method:'unverified-alias'};
 }catch{return {equivalent:null,method:'invalid-or-unsupported'};}
}
async function runSelfCheck(tabId,expectedUrl,includeGeolocation=false){
 const tab=await checkedTarget(tabId,expectedUrl);
 const {snapshot,profile:configured,applicability:flags}=await EnvironmentStore.forUrl(tab.url);
 const {enabled,inScope}=flags;
 const applicability={...flags,reason:!enabled?'扩展关闭；原生读值，不参与伪装比较':!inScope?'当前页不在隐藏范围或已排除；原生读值，不参与伪装比较':'仅对启用且有配置值的能力参与伪装比较'};
 const results=await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'MAIN',func:selfCheckMainWorld,args:[includeGeolocation===true]});
 const actual=results?.[0]?.result;await checkedTarget(tabId,tab.url);
 if(!actual||actual.url!==tab.url)throw Error('导航使检测结果过期，请重新检测');
 await EnvironmentStore.assertCurrent(snapshot);
 await recordDiagnostic('selfcheck','SUCCESS');
 const timezoneComparison=applicability.timezone?compareDiagnosticTimezones(actual.timezone,configured.timezone):{equivalent:null,method:'not-applicable'};
 const timezone=timezoneComparison.equivalent;
 const toleranceDegrees=0.001,g=actual.geolocation,c=configured.location;
 const location=applicability.location&&g?.status==='success'&&Number.isFinite(g.latitude)&&Number.isFinite(g.longitude)?Math.abs(g.latitude-c.latitude)<=toleranceDegrees&&Math.abs(g.longitude-c.longitude)<=toleranceDegrees:null;
 const locationComparison={toleranceDegrees,reason:'经纬度各轴绝对差均 ≤ 0.001 度才视为一致；这是角度容差，不是精确米值（经度距离随纬度变化），也不是设备定位精度。配置已包含按站点固定的微偏移，不能据此推断真实位置。'+(!applicability.location?'此能力不适用，不参与伪装比较。':g?.status!=='success'?'定位尚未成功实测，不参与比较。':'')};
 return {actual,configured,applicability,comparison:{timezone:timezoneComparison,location:locationComparison},checkedAt:new Date().toISOString(),scope:'当前主 frame 页面 JavaScript；未验证请求头、其他 iframe 或 worker；JS结果不证明原生覆盖；首次同步读取可能原生',matches:{timezone,location,language:applicability.language?actual.language===configured.language:null,languages:applicability.language?JSON.stringify(actual.languages)===JSON.stringify(configured.languages):null}};
}
// Manual, read-only state summary. Never call environment application, probes,
// ChromeSetting.set/clear, or recordDiagnostic from this path.
async function diagnosticSnapshot(options={}){
 const read=async fn=>{try{return {ok:true,value:await fn()};}catch{return {ok:false,value:null};}};
 const [configRead,mapRead,applicationRead]=await Promise.all([
  read(()=>chrome.storage.local.get(['configRevision','extensionEnabled','pendingApplication'])),
  read(()=>chrome.storage.local.get('mapStylePreference')),
  read(()=>typeof getApplicationReport==='function'?getApplicationReport():chrome.storage.session.get('applicationReport').then(d=>d.applicationReport||null))
 ]);
 const d=configRead.value||{},mapData=mapRead.value||{},report=applicationRead.value;
 const safeRevision=v=>Number.isSafeInteger(v)&&v>=0?v:null;
 const pending=d.pendingApplication;
 const reasons=['BROWSER_TRUST_RESTRICTED','RUNTIME_APPLY_FAILED','EXTENSION_TRANSITION_FAILED','PAGE_APPLICATION_DEFERRED','页面缓存与JS兜底需后续导航或主动应用'];
 const pendingApplication=pending?{revision:safeRevision(pending.revision),state:['saved','error','pending','deferred'].includes(pending.state)?pending.state:'unknown',reason:reasons.includes(pending.reason)?pending.reason:'OTHER'}:null;
 const statuses=['synced','reload-requested','deferred','excluded','unsupported','failed','blocked','fallback','stale','unknown'];
 const counts=Object.fromEntries(statuses.map(status=>[status,0]));
 const rows=Array.isArray(report?.rows)?report.rows:[];
 for(const row of rows)counts[statuses.includes(row?.status)?row.status:'unknown']++;
 const stored=mapData.mapStylePreference,valid=['bright','liberty','3d'].includes(stored);
 // Counts only. No tab IDs, origins, worker URLs, coordinates or diagnostic strings.
 const resources={...sessionCounts(),...navigationCounts(),...childCounts(),...workerCounts(),...timezoneCounts()};
 const snapshot={resources,version:chrome.runtime.getManifest().version,configReadStatus:configRead.ok?'ok':'error',revision:configRead.ok?safeRevision(d.configRevision??0):null,enabled:configRead.ok?d.extensionEnabled!==false:null,pendingApplication,application:{readStatus:applicationRead.ok?'ok':'error',present:applicationRead.ok?!!report:null,total:applicationRead.ok?rows.length:null,counts:applicationRead.ok?counts:null},map:{readStatus:!mapRead.ok?'error':valid?'saved':stored===undefined?'missing':'invalid',storedPreference:valid?stored:null,effectivePreference:!mapRead.ok?null:valid?stored:'liberty'},checkedAt:new Date().toISOString()};
 if(options?.includeSensitive===true&&typeof chrome.runtime.id==='string')snapshot.extensionId=chrome.runtime.id;
 if(typeof getWorkerCleanupState==='function'){
  const {pendingCount,terminatedCount,unconfirmedCount}=getWorkerCleanupState();
  snapshot.workerCleanup={pendingCount,terminatedCount,unconfirmedCount};
 }
 const workerRead=await read(()=>readWorkerControl());snapshot.workerControl=workerRead.ok?{...workerRead.value,readStatus:'ok'}:{enabled:null,readStatus:'error'};
 return snapshot;
}
const DIAG_TYPES=['geo','environment','config','selfcheck','reload'];
const DIAG_REASONS=['SUCCESS','TIMEOUT','ALL_PROVIDERS_FAILED','SUPERSEDED','UPDATE_FAILED','attached','attaching','detached','excluded','unsupported','blocked','error','SAVED','APPLIED','FAILED','DEFERRED'];
let diagnosticQueue=Promise.resolve();
function sanitizeDiagnostic(e){return {time:typeof e.time==='string'&&/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(e.time)?e.time:new Date().toISOString(),type:DIAG_TYPES.includes(e.type)?e.type:'environment',reason:DIAG_REASONS.includes(e.reason)?e.reason:'FAILED'};}
function recordDiagnostic(type,reason){const task=diagnosticQueue.catch(()=>{}).then(async()=>{const d=await chrome.storage.session.get('diagnostics');const events=Array.isArray(d.diagnostics)?d.diagnostics:[];await chrome.storage.session.set({diagnostics:[...events.slice(-99).map(sanitizeDiagnostic),sanitizeDiagnostic({time:new Date().toISOString(),type,reason})]});});diagnosticQueue=task;return task;}
async function diagnosticReport(){await diagnosticQueue.catch(()=>{});const d=await chrome.storage.session.get('diagnostics');return {version:chrome.runtime.getManifest().version,scope:'仅扩展近期结构化事件；不含站点、坐标、原始错误或API响应',events:(Array.isArray(d.diagnostics)?d.diagnostics:[]).slice(-100).map(sanitizeDiagnostic)};}
function clearDiagnostics(){const task=diagnosticQueue.catch(()=>{}).then(()=>chrome.storage.session.set({diagnostics:[]}));diagnosticQueue=task;return task;}
