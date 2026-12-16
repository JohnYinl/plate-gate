import { EnvironmentStore } from './background/environment-store.js';
import { isAttachableUrl } from './background/environment.js';
import { nativeOverrideState, overrideSessionKey } from './background/native-commands.js';
import { debuggerSendCommand } from './background/child-sessions.js';

export { timezoneCounts, applyTimezoneNative, clearTimezoneObservations, forgetTimezoneRuntime, getTimezoneRuntimeStatus, handleTimezoneMessage, notifyAllTimezoneTabs, notifyTimezoneTab };

// 后台能力协调；网页只收到时区，不收到坐标、预设或其他私有配置。
const timezoneNativeOperations=new Map();
const pendingTimezoneNativeOperations=new Set();
let timezoneSequence=Date.now()*1000;
const timezoneNativeWarnings=new Map();
const timezoneObservations=new Map();
function clearTimezoneObservations(tabId){for(const [key,value]of timezoneObservations)if(value.tabId===tabId)timezoneObservations.delete(key);}
async function timezonePayload(tabId){
 const tab=await chrome.tabs.get(tabId),url=tab.url||'';
 const {snapshot,profile,applicability}=await EnvironmentStore.forUrl(url);
 const config=snapshot.timezoneConfig;
 await EnvironmentStore.assertCurrent(snapshot);
 const current=await chrome.tabs.get(tabId);if(current.url!==url)throw Error('时区目标已导航');
 const active=applicability.timezone;
 const operations=[...pendingTimezoneNativeOperations].filter(x=>x.tabId===tabId);
 const root=timezoneNativeOperations.get('tab:'+tabId+'/root');
 return {enabled:!!active,timezone:active?profile.timezone:'',revision:profile.revision,sequence:++timezoneSequence,nativeEnhancement:config.nativeEnhancement===true,nativeApplied:!!(root?.applied&&root.timezone===profile.timezone&&root.revision===profile.revision),nativeSettled:operations.every(x=>!x.pending)};
}
async function notifyTimezoneTab(tabId){
 if(typeof chrome.tabs.sendMessage!=='function')return;
 try{await chrome.tabs.sendMessage(tabId,{action:'ipgeoTimezoneChanged'});}catch{}
}
async function notifyAllTimezoneTabs(){for(const tab of await chrome.tabs.query({}))if(Number.isInteger(tab.id)&&isAttachableUrl(tab.url))await notifyTimezoneTab(tab.id);}
async function applyTimezoneNative(session,profile,failures,check){
 const key=overrideSessionKey(session),known=nativeOverrideState.get(key);
 const wanted=profile.nativeTimezoneEnhancement===true?profile.timezone:'';
 const revision=profile.revision??(await chrome.storage.local.get('configRevision')).configRevision??0;
 const token={tabId:session.tabId,revision,timezone:wanted,pending:true,applied:false};
 timezoneNativeOperations.set(key,token);
 pendingTimezoneNativeOperations.add(token);
 try{
  check();
  // 新会话已证明未覆盖；JS 默认路径不发送不必要的清除命令。
  if(profile.nativeTimezoneEnhancement===true||wanted||known?.['Emulation.setTimezoneOverride']!==false)await debuggerSendCommand(session,'Emulation.setTimezoneOverride',{timezoneId:wanted});
  check();token.applied=!!wanted;timezoneNativeWarnings.delete(key);
 }catch(error){
  if(error.staleAttachment)throw error;
  const warning={message:error.message,restricted:error.message.includes('BROWSER_TRUST_RESTRICTED:'),revision};
  timezoneNativeWarnings.set(key,warning);
  // 需要原生增强时允许 JS 接管；清除失败则无法保证原生状态，保留真实错误。
  if(!wanted)failures.push('Emulation.setTimezoneOverride: '+error.message);
 }finally{token.pending=false;pendingTimezoneNativeOperations.delete(token);if(Number.isInteger(session.tabId))void notifyTimezoneTab(session.tabId);}
}
function forgetTimezoneRuntime(session){
 const key=overrideSessionKey(session);timezoneNativeOperations.delete(key);timezoneNativeWarnings.delete(key);
 if(!session.sessionId){const prefix=key.slice(0,key.lastIndexOf('/')+1);for(const item of [...timezoneNativeOperations.keys()])if(item.startsWith(prefix)){timezoneNativeOperations.delete(item);timezoneNativeWarnings.delete(item);}}
}
async function getTimezoneRuntimeStatus(tabId,snapshot){
 const {timezoneConfig:config,revision}=snapshot||await EnvironmentStore.read();const warnings=[...timezoneNativeWarnings.entries()].filter(([key])=>key.startsWith('tab:'+tabId+'/')).map(([,v])=>v.message);

 const frames=[...timezoneObservations.values()].filter(x=>x.tabId===tabId&&x.result.revision===revision);
 const main=frames.find(x=>x.frameId===0)?.result||null;
 return {mode:main?.mode||'waiting',revision:main?.revision??null,timezone:main?.timezone||null,nativeEnhancement:config.nativeEnhancement,warnings,observation:'内容脚本回报缓存；页面实值需显式检测',frames:frames.map(x=>({frameId:x.frameId,mode:x.result?.mode||'unconfirmed',revision:x.result?.revision??null})),firstReadProtected:false,limitations:'Chrome首次读取存在配置送达窗口；URL/module Worker、SharedWorker、ServiceWorker未覆盖；已运行Worker需重建'};
}
// Opaque data documents have no HTTP origin. Only serve an active child of
// a web page, identified by Chrome, through the read-only timezone channel.
async function readEmbeddedTimezone(sender){
 const {tab,frameId,documentId}=sender;
 const frame=await chrome.webNavigation.getFrame({tabId:tab.id,frameId,documentId});
 if(!frame||frame.documentId!==documentId||frame.parentFrameId<0||
    frame.documentLifecycle!=='active'||frame.url!==sender.url)throw Error('内嵌页面已变化');
 const parent=await chrome.webNavigation.getFrame({tabId:tab.id,frameId:frame.parentFrameId});
 if(!parent||!isAttachableUrl(parent.url)||parent.documentId!==frame.parentDocumentId||
    parent.documentLifecycle!=='active')throw Error('无法确认上级网页');
 return timezonePayload(tab.id);
}
function handleTimezoneMessage(request,sender,respond){
 if(!['ipgeoTimezoneRead','ipgeoTimezoneObserved'].includes(request?.action))return false;
 const senderUrl=isAttachableUrl(sender.url||'')?sender.url:sender.origin;
 if(request.action==='ipgeoTimezoneRead'&&sender.id===chrome.runtime.id&&Number.isInteger(sender.tab?.id)&&
    Number.isInteger(sender.frameId)&&sender.frameId>0&&sender.documentId&&sender.documentLifecycle==='active'&&
    /^data:text\/html(?:;|,)/i.test(sender.url||'')&&isAttachableUrl(sender.tab.url)){
  readEmbeddedTimezone(sender).then(payload=>respond({ok:true,payload})).catch(()=>respond({ok:false}));
  return true;
 }
 if(sender.id!==chrome.runtime.id||!Number.isInteger(sender.tab?.id)||!Number.isInteger(sender.frameId)||!isAttachableUrl(senderUrl||'')){respond({ok:false,error:'时区读取来源无效'});return true;}
 if(request.action==='ipgeoTimezoneObserved'){
  const s=request.snapshot;
  if(sender.documentLifecycle&&sender.documentLifecycle!=='active'){respond({ok:false});return true;}
  if(s&&Number.isSafeInteger(s.revision)&&['waiting','native','js','engine'].includes(s.mode)){
   const key=sender.tab.id+'/'+sender.frameId;
   const old=timezoneObservations.get(key);
   if(!old||s.revision>=old.result.revision)timezoneObservations.set(key,{tabId:sender.tab.id,frameId:sender.frameId,documentId:sender.documentId||null,result:{revision:s.revision,mode:s.mode,timezone:typeof s.timezone==='string'?s.timezone.slice(0,128):null}});
  }respond({ok:true});return true;
 }
 timezonePayload(sender.tab.id).then(payload=>respond({ok:true,payload})).catch(error=>respond({ok:false,error:error.message}));return true;
}

function timezoneCounts() {
  return {observations: timezoneObservations.size, nativeOperations: timezoneNativeOperations.size, pendingTimezone: pendingTimezoneNativeOperations.size, warnings: timezoneNativeWarnings.size};
}
