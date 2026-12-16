import { disableFallbacks, restoreFallbackTabs } from './fallback.js';
import { advanceReloadGeneration, pendingNativeReloadTabs, pendingSpoofReloadTabs, reloadPendingTabs } from './site-navigation.js';
import { clearLanguageHeaderRules, syncLanguageHeaderRulesFromStorage, unregisterSpoofContentScripts } from './language-rules.js';
import { advanceAttachmentGeneration, attachedTabIds, detachAllDebuggerTabs, setDebuggerState } from './sessions.js';
import { applyConfirmedWebRtc, preserveLegacyLocationSource } from '../configuration.js';
import { applyWebRtcSettings, setWebRtcPolicyValue } from './webrtc.js';
import { advanceGeoGeneration, updateGeolocation } from './location.js';
import { attachEligibleTabs } from './reconcile.js';
import { EXTENSION_ENABLED_KEY, getExtensionEnabled } from './platform.js';
import { notifyAllTimezoneTabs } from '../timezone-runtime.js';
import { hasOwnDebuggerSession } from './native-commands.js';
import { ChildSessions } from './child-sessions.js';
import { ensureWorkerTargetScanner } from './workers.js';

export { getExtensionState, initializeExtension, initializePromise, setExtensionEnabled };

async function clearRuntimeSideEffects(options = {}) {
  advanceReloadGeneration();
  pendingSpoofReloadTabs.clear();
  reloadPendingTabs.clear();
  await unregisterSpoofContentScripts();
  pendingNativeReloadTabs.clear();
  const cleared=await disableFallbacks();
  await detachAllDebuggerTabs();
  await clearLanguageHeaderRules();
  if (Number.isInteger(options.revision)) await applyConfirmedWebRtc(options.revision);
  else await setWebRtcPolicyValue(null).catch(() => console.warn('WebRTC 控制权释放未确认'));
  if(!cleared)throw Error('部分网页脚本未确认撤销，请刷新对应网页');
}

async function activateRuntimeSideEffects(options = {}) {
  await unregisterSpoofContentScripts();
  await syncLanguageHeaderRulesFromStorage();

  if (Number.isInteger(options.revision)) await applyConfirmedWebRtc(options.revision);
  else await applyWebRtcSettings().catch(() => console.warn('WebRTC 设置未能核实，其他地域功能继续运行'));
  // v1.9.2：SW 冷启动（含 alarm 唤醒）传 geoForce:false——位置没变就完全不碰页面；
  // 只有用户手动启用扩展时才 geoForce:true 主动校正一次
  await updateGeolocation(Boolean(options.geoForce));
  await attachEligibleTabs(false, {headersReady:true});
}

async function getExtensionState() {
  return {
    enabled: await getExtensionEnabled()
  };
}

let extensionTransitionQueue = Promise.resolve();
function queueExtensionTransition(task) {
  const next = extensionTransitionQueue.catch(() => {}).then(task);
  extensionTransitionQueue = next.catch(() => {});
  return next;
}

async function setExtensionEnabled(enabled, options = {}) {
  advanceGeoGeneration();
  // Invalidate in-flight reloads as soon as disable is requested, even if init is still queued.
  if (!enabled) {
    advanceAttachmentGeneration();
    advanceReloadGeneration();
    pendingSpoofReloadTabs.clear();
    pendingNativeReloadTabs.clear();
    reloadPendingTabs.clear();
  }
  return queueExtensionTransition(async () => {
  const normalized = Boolean(enabled);
  const revision = options.revision;
  const versioned = Number.isInteger(revision);
  const {pendingApplication:pending = null} = await chrome.storage.local.get('pendingApplication');
  const previousPending = pending?.reason === 'EXTENSION_TRANSITION_FAILED' ? pending.previousPending || null : pending;
  // Persist the requested switch and conflict token in the same storage write,
  // before fallible browser APIs. A failed runtime transition is not a failed save.
  await chrome.storage.local.set({ [EXTENSION_ENABLED_KEY]: normalized, ...(versioned ? {configRevision:revision} : {}) });
  await notifyAllTimezoneTabs();
  try {
    if (normalized) await activateRuntimeSideEffects({ geoForce: true, revision });
    else await clearRuntimeSideEffects({revision});
    if (pending?.reason === 'EXTENSION_TRANSITION_FAILED') await chrome.storage.local.set({pendingApplication:previousPending});
  } catch (error) {
    if (!versioned) throw error;
    const pendingApplication = {revision,state:'error',reason:'EXTENSION_TRANSITION_FAILED',enabled:normalized,previousPending};
    await chrome.storage.local.set({pendingApplication});
    throw Object.assign(Error('总开关已保存，但运行态启停未完成；不能确认所有控制已释放，请重试总开关'),{saved:true,revision,pendingApplication});
  }
  return getExtensionState();
  });
}

// v1.9.2：幂等守卫——onInstalled/onStartup 与顶层调用在同一 SW 实例内只跑一次完整初始化
let initializePromise = null;
async function initializeSidePanel() {
  try { await chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true}); }
  catch (error) { console.warn('Side panel initialization failed', error); }
}
function initializeExtension() {
  if (initializePromise) return initializePromise;
  initializePromise = queueExtensionTransition(async () => {
  await initializeSidePanel();
  await restoreFallbackTabs();
  await preserveLegacyLocationSource();
  // SW 休眠重启后内存全空，但 chrome.debugger 会话可能还活着：
  // 从 getTargets 重建归属状态，避免重复 attach / 状态机与实际会话脱节
  try {
    const targets = await chrome.debugger.getTargets();
    for (const target of targets || []) {
      if (!target.attached || target.type !== 'page' || !Number.isInteger(target.tabId)) continue;
      if (target.extensionId || !/^https?:/i.test(target.url || '')) continue;
      if (!await hasOwnDebuggerSession(target.tabId)) continue;
      attachedTabIds.add(target.tabId);
      ChildSessions.ensure(target.tabId);
      setDebuggerState(target.tabId, 'attached', '统一环境已附加');
      await ensureWorkerTargetScanner();
    }
  } catch (rebuildError) {}

  if (await getExtensionEnabled()) {
    // v1.9.2：冷启动走非 force——出口位置没变就完全不刷新任何页面
    await activateRuntimeSideEffects({ geoForce: false });
  } else {
    await clearRuntimeSideEffects();
  }
  }).catch(error => {
    initializePromise = null;
    console.error('初始化失败:', error);
  });
  return initializePromise;
}
