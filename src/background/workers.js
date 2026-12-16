import { WORKER_RISK, normalizeWorkerConfig, queueConfiguration, readConfiguration } from '../configuration.js';
import { DEBUGGER_PROTOCOL_VERSION, chromeCall, getExtensionEnabled } from './platform.js';
import { attachedTabIds, attachmentGeneration, attachmentOwners, debuggerStateByTab, setDebuggerState } from './sessions.js';
import { applicationRow, getApplicationReport, putApplicationRow } from '../application.js';
import { browserTrustRestriction, configureDebuggerSession, forgetNativeOverrides, readNativeIdentity } from './native-commands.js';
import { isAttachableUrl } from './environment.js';
import { EnvironmentStore } from './environment-store.js';

export { workerCounts, applyWorkerControl, cancelDirectWorkerTask, convergeTerminalWorkerCleanup, detachDirectWorkerTarget, directWorkerOwners, directlyAttachedWorkerTargets, ensureWorkerTargetScanner, getWorkerCleanupState, notifyWorkerCleanup, readWorkerControl, scanUnattachedWorkerTargets, setWorkerCleanupFailure, stopWorkerTargetScannerIfIdle, waitForDirectWorkerTask, workerControlAllowed, workerTargetScanFlight };

const directlyAttachedWorkerTargets = new Map();
const directWorkerOwners = new Map();
let workerTargetScanFlight = null;
let workerTargetScanTimer = null;
let workerControlGeneration = 0;
let workerRuntimeEnabled = false;
async function readWorkerControl(){
  const d=await chrome.storage.local.get('workerConfig');
  return {enabled:normalizeWorkerConfig(d.workerConfig).sharedWorkerEnabled,label:'独立Worker接管（高级，含SharedWorker）',risk:WORKER_RISK};
}
async function applyWorkerControl(config,revision){
  workerControlGeneration++;
  workerRuntimeEnabled=config.sharedWorkerEnabled===true;
  stopWorkerTargetScannerIfIdle();
  const failures=[];
  if(!workerRuntimeEnabled){
    for(const owner of directWorkerOwners.values())cancelDirectWorkerTask(owner);
    // Do not await a late native attach: its generation fence owns the cleanup.
    for(const [id,owner] of directWorkerOwners){
      try{await detachDirectWorkerTarget(id,owner,{retry:true});}catch(error){failures.push(error);}
    }
  }else await ensureWorkerTargetScanner();
  const active=workerRuntimeEnabled&&await getExtensionEnabled();
  const state=failures.length?'error':active?'active':'inactive';
  await chrome.storage.local.set({workerApplication:{revision,state,reason:failures.length?'WORKER_CLEANUP_FAILED：独立Worker已保存关闭，但原生会话未释放，请本区重试关闭':workerRuntimeEnabled?(active?WORKER_RISK:'独立Worker选项已保存；总开关未启用，未执行接管'):workerTargetScanFlight?'独立Worker已关闭，迟到附加清理待确认；旧版本残留无法保证释放':'独立Worker已关闭；已知连接清理完成，旧版本残留无法保证释放'}});
  if(failures.length)throw Object.assign(Error('独立Worker已保存关闭，但原生清理失败；请本区重试关闭'),{workerFailure:true,saved:true,revision});
}
async function workerControlAllowed(){
  const generation=workerControlGeneration;
  const control=await readWorkerControl();
  if(generation!==workerControlGeneration)return false;
  workerRuntimeEnabled=control.enabled;
  return control.enabled;
}

function cancelDirectWorkerTask(owner) {
  owner.cancelled = true;
  owner.cancelTask?.();
}

// A cleanup ledger, not a claim that the native session has been released.
function getWorkerCleanupState(tabId = null) {
  const items = [...directWorkerOwners].filter(([, owner]) =>
    (tabId === null || owner.tabId === tabId) && (owner.cancelled || owner.cleanup || owner.cleanupError)
  ).map(([targetId, owner]) => ({targetId,tabId:owner.tabId,
    lifecycle:owner.terminalEvidence === true ? 'terminated' : owner.lifecycle || 'unknown',
    terminalEvidence:owner.terminalEvidence === true,lastError:owner.cleanupError?.message || null,nativeReleased:false}));
  const terminatedCount = items.filter(item => item.terminalEvidence).length;
  return {pendingCount:items.length,terminatedCount,unconfirmedCount:items.length-terminatedCount,items};
}

function setWorkerCleanupFailure(owner, error) {
  const previous = debuggerStateByTab.get(owner.tabId);
  if (previous !== owner.cleanupFailureState) owner.beforeCleanupFailure = previous;
  owner.cleanupFailureState = setDebuggerState(owner.tabId,'error',error.message);
}

function convergeTerminalWorkerCleanup(targetId, owner) {
  return queueConfiguration(async () => {
    if (directWorkerOwners.get(targetId) !== owner || !owner.terminalEvidence) return;
    if (debuggerStateByTab.get(owner.tabId) === owner.cleanupFailureState) {
      const previous = owner.beforeCleanupFailure;
      setDebuggerState(owner.tabId,previous?.status || (attachedTabIds.has(owner.tabId)?'attached':'detached'),previous?.message || '统一环境未附加',previous?.failures);
    }
    const c = await readConfiguration(), pending = c.pendingApplication;
    const report = await getApplicationReport();
    const row = report?.rows.find(row => row.tabId === owner.tabId);
    if (report?.revision === c.revision && row?.reason === 'WORKER_CLEANUP_FAILED' && row.workerCleanupTargets?.every(id => directWorkerOwners.get(id)?.terminalEvidence)) {
      if (row.beforeWorkerCleanup) await putApplicationRow(report.id,row.beforeWorkerCleanup);
    }
    // Only a late cleanup failure after an otherwise completed transition has
    // this provenance. Generic transition/privacy/DNR failures cannot converge.
    if (pending?.reason === 'EXTENSION_TRANSITION_FAILED' && pending.workerCleanupTargets?.length && pending.workerCleanupTargets.every(id => directWorkerOwners.get(id)?.terminalEvidence)) {
      if (directWorkerOwners.get(targetId) === owner && owner.terminalEvidence) await chrome.storage.local.set({pendingApplication:pending.previousPending || null});
    }
    notifyWorkerCleanup(owner.tabId);
  });
}

function notifyWorkerCleanup(tabId) {
  try {
    const sent = chrome.runtime.sendMessage({action:'environmentStateChanged',tabId},()=>{void chrome.runtime.lastError;});
    if (sent?.catch) sent.catch(()=>{});
  } catch {}
}

function waitForDirectWorkerTask(owner, task) {
  // Cancel only business waiting; the native command and ownership remain real.
  return owner.cancellation ? Promise.race([task, owner.cancellation.then(() => {
    throw Object.assign(Error('Worker 配置任务已取消，原生清理待确认'), {staleAttachment:true});
  })]) : task;
}

async function detachDirectWorkerTarget(targetId, owner = directWorkerOwners.get(targetId), options = {}) {
  if (!owner || directWorkerOwners.get(targetId) !== owner) return;
  if (owner.cleanup) return owner.cleanup;
  if (owner.cleanupError && !options.retry) throw owner.cleanupError;
  cancelDirectWorkerTask(owner);
  const lifecycleVersion = owner.lifecycleVersion;
  owner.cleanup = (async () => {
    try { await chromeCall(chrome.debugger.detach.bind(chrome.debugger), {targetId}); }
    catch (error) {
      if (directWorkerOwners.get(targetId) !== owner) return; // onDetach already confirmed release.
      owner.cleanupError = error;
      if (!owner.terminalEvidence && owner.lifecycleVersion === lifecycleVersion) setWorkerCleanupFailure(owner,error);
      notifyWorkerCleanup(owner.tabId);
      throw error;
    }
    if (directWorkerOwners.get(targetId) === owner) {
      directWorkerOwners.delete(targetId);
      forgetNativeOverrides({targetId});
      directlyAttachedWorkerTargets.delete(targetId);
      notifyWorkerCleanup(owner.tabId);
      if (!attachedTabIds.has(owner.tabId) && ![...directlyAttachedWorkerTargets.values()].includes(owner.tabId)) {
        setDebuggerState(owner.tabId,'detached','统一环境未附加');
      }
    }
  })().finally(() => { owner.cleanup = null; });
  return owner.cleanup;
}

function scanUnattachedWorkerTargets() {
  // Keep the flight until late native attach and its cleanup finish. New
  // generations cannot acquire a target while old cleanup can detach it.
  if (workerTargetScanFlight) return workerTargetScanFlight;
  const generation = attachmentGeneration;
  const workerGeneration = workerControlGeneration;
  const scan = (async () => {
    if (!await workerControlAllowed() || workerGeneration !== workerControlGeneration || !attachedTabIds.size || !await getExtensionEnabled() || generation !== attachmentGeneration) return;
    const tabs = new Map();
    for (const tabId of attachedTabIds) {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (isAttachableUrl(tab.url)) tabs.set(tabId, {url:tab.url, origin:new URL(tab.url).origin, owner:attachmentOwners.get(tabId)});
      } catch (error) {}
    }
    const targets = await chrome.debugger.getTargets();
    for (const target of targets) {
      if (!workerRuntimeEnabled || workerGeneration !== workerControlGeneration || generation !== attachmentGeneration) return;
      if (target.type !== 'worker' || target.attached || target.extensionId || directWorkerOwners.has(target.id)) continue;
      let origin;try { origin = new URL(target.url).origin; } catch { continue; }
      const owner = [...tabs].find(([, tab]) => tab.origin === origin);
      if (!owner) continue;
      const [tabId, tab] = owner;
      const token = {tabId, url:target.url, generation, cancelled:false};
      token.cancellation = new Promise(resolve => { token.cancelTask = resolve; });
      const current = () => workerRuntimeEnabled && workerGeneration === workerControlGeneration && !token.cancelled && generation === attachmentGeneration && attachedTabIds.has(tabId) && attachmentOwners.get(tabId) === tab.owner;
      const check = () => { if (!current()) throw Object.assign(Error('Worker 附加任务已过期'),{staleAttachment:true}); };
      try {
        const targetContext = await EnvironmentStore.forUrl(target.url);
        if (!targetContext.active) continue;
        check();
        const targetSession = {targetId:target.id};
        await chromeCall(chrome.debugger.attach.bind(chrome.debugger), targetSession, DEBUGGER_PROTOCOL_VERSION);
        directWorkerOwners.set(target.id, token);
        directlyAttachedWorkerTargets.set(target.id, tabId);
        check();
        const identity = await readNativeIdentity(tabId, {tabId});
        check();
        await EnvironmentStore.assertCurrent(targetContext.snapshot);
        const {profile} = targetContext;
        check();
        const failures = await waitForDirectWorkerTask(token, configureDebuggerSession(targetSession, profile, identity, {fresh:true,autoAttach:false,targetType:'worker', isCurrent:()=>current()&&directWorkerOwners.get(target.id)===token}));
        if (failures.length && current()) {
          // A ready/reacquired Worker is not synchronized just because attach
          // succeeded. Publish its real capability refusal to its owning page.
          await queueConfiguration(async () => {
            if (!current() || directWorkerOwners.get(target.id) !== token) return;
            const c = await readConfiguration();
            if (!current()) return;
            const message = `worker ${target.id}: ${failures.join(' | ')}`;
            const previous = debuggerStateByTab.get(tabId);
            setDebuggerState(tabId,'error',previous?.status === 'error' ? `${previous.message} | ${message}` : message);
            const restriction = browserTrustRestriction({failures});
            const pendingApplication = {revision:c.revision,state:'error',reason:restriction.only?'BROWSER_TRUST_RESTRICTED':'RUNTIME_APPLY_FAILED'};
            if (c.pendingApplication?.reason !== 'EXTENSION_TRANSITION_FAILED') await chrome.storage.local.set({pendingApplication});
            const report = await getApplicationReport();
            if (current() && report?.revision === c.revision) await putApplicationRow(report.id,applicationRow({id:tabId,url:tab.url},'failed',restriction.only?'BROWSER_TRUST_RESTRICTED':'CDP_APPLY_FAILED',!restriction.only));
          });
        }
      } catch (error) {
        if (!current() || error.staleAttachment) {
          try { await detachDirectWorkerTarget(target.id, token); }
          catch (cleanupError) {
            if (directWorkerOwners.get(target.id) !== token || token.terminalEvidence) continue;
            setWorkerCleanupFailure(token,cleanupError);
            const c = await readConfiguration();
            const enabled = await getExtensionEnabled();
            if (directWorkerOwners.get(target.id) !== token || token.terminalEvidence) continue;
            if (!c.config.workerConfig.sharedWorkerEnabled && enabled) {
              await chrome.storage.local.set({workerApplication:{revision:c.revision,state:'error',reason:'WORKER_CLEANUP_FAILED：高级关闭后迟到附加的原生清理被拒绝，请本区重试关闭'}});
              notifyWorkerCleanup(tabId);
              continue;
            }
            const pendingApplication = {revision:c.revision,state:'error',reason:'EXTENSION_TRANSITION_FAILED',enabled,previousPending:c.pendingApplication?.reason === 'EXTENSION_TRANSITION_FAILED' ? c.pendingApplication.previousPending : c.pendingApplication};
            if (c.pendingApplication?.reason !== 'EXTENSION_TRANSITION_FAILED' || c.pendingApplication.workerCleanupTargets) pendingApplication.workerCleanupTargets = [...new Set([...(c.pendingApplication?.workerCleanupTargets || []),target.id])];
            await chrome.storage.local.set({pendingApplication});
            const report = await getApplicationReport();
            const row = report?.rows.find(row => row.tabId === tabId);
            if (directWorkerOwners.get(target.id) === token && report?.revision === c.revision && row && (row.status !== 'failed' || row.reason === 'WORKER_CLEANUP_FAILED')) await putApplicationRow(report.id,applicationRow({id:tabId,url:tab.url},'failed','WORKER_CLEANUP_FAILED',false,{workerCleanupTargets:[...new Set([...(row.workerCleanupTargets || []),target.id])],beforeWorkerCleanup:row.beforeWorkerCleanup || row}));
          }
          continue;
        }
        if (!/another debugger|already attached|target closed|cannot access|chrome-extension:\/\//i.test(error.message)) console.warn(`Direct worker attach failed for ${target.id}:`, error.message);
      }
    }
  })().finally(() => { if (workerTargetScanFlight === scan) workerTargetScanFlight = null; });
  workerTargetScanFlight = scan;
  return scan;
}

async function ensureWorkerTargetScanner() {
  const generation=workerControlGeneration,attachment=attachmentGeneration;
  if (!await workerControlAllowed() || !await getExtensionEnabled()) return;
  if(generation!==workerControlGeneration||attachment!==attachmentGeneration||!workerRuntimeEnabled)return;
  if (workerTargetScanTimer || !attachedTabIds.size) return;
  workerTargetScanTimer = setInterval(() => {
    scanUnattachedWorkerTargets().catch(error => {
      console.warn('Worker target scan failed:', error.message);
    });
  }, 100);
  scanUnattachedWorkerTargets().catch(error => {
    console.warn('Worker target scan failed:', error.message);
  });
}

function stopWorkerTargetScannerIfIdle() {
  if ((workerRuntimeEnabled && attachedTabIds.size) || !workerTargetScanTimer) return;
  clearInterval(workerTargetScanTimer);
  workerTargetScanTimer = null;
}

function workerCounts() {
  return {workerOwners: directWorkerOwners.size, workerTargets: directlyAttachedWorkerTargets.size};
}
