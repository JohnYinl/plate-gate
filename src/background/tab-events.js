import { cancelTabReloads, captureReloadGuard, clearSpoofReady, earlyTabNavigation, hasSpoofReady, navigationStateByTab, observeNavigation, pendingNativeReloadTabs, pendingSpoofReloadTabs, reloadPendingTabs, reloadTabIfCommitted, requestSpoofReload, setSpoofReady, setTabBlocked, verifyNavigationProof } from './site-navigation.js';
import { clearTimezoneObservations } from '../timezone-runtime.js';
import { expireApplicationTarget } from '../application.js';
import { fallbackSpoofTabs, injectFallbackSpoof, forgetFallback } from './fallback.js';
import { attachedTabIds, attachingTabs, attachmentGeneration, attachmentOwners, clearDebuggerTabState, debuggerStateByTab, reconcilingTabs, setDebuggerState } from './sessions.js';
import { getExtensionEnabled } from './platform.js';
import { isAttachableUrl, isUrlInSiteScope } from './environment.js';
import { verifySessionControlsUrl } from './native-commands.js';
import { getSiteScopeConfig } from './environment-store.js';
import { reconcileTabEnvironment } from './reconcile.js';
import { syncLanguageHeaderRulesFromStorage } from './language-rules.js';

chrome.tabs.onCreated.addListener(tab=>earlyTabNavigation(tab.id,tab.pendingUrl||tab.url));
chrome.webNavigation.onBeforeNavigate.addListener(details=>{if(details.frameId===0)earlyTabNavigation(details.tabId,details.url,true);});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if(changeInfo.status==='loading')clearTimezoneObservations(tabId);
  if (changeInfo.url) {
    expireApplicationTarget(tabId,changeInfo.url).catch(error=>console.warn('Application target update failed',error.message));
    // Cancel only intents for another navigation; same-URL commit retains its required reload.
    const expected = pendingSpoofReloadTabs.get(tabId) || pendingNativeReloadTabs.get(tabId);
    if (expected && expected !== changeInfo.url) cancelTabReloads(tabId);
  }
  // v1.7.8：兜底模式下的 tab 导航后重注（loading 注入覆盖已有 frame，complete 再补后建 frame；函数内有幂等标记）
  if (fallbackSpoofTabs.has(tabId) && (changeInfo.status === 'loading' || changeInfo.status === 'complete')) {
    injectFallbackSpoof(tabId, changeInfo.url || (tab && tab.url)).catch(() => {});
  }
  // 首屏证据只继承导航前配置完成的同站点活会话，并核对真实文档与导航 token。
  // 迟到附加、错误目标或 complete 本身不提供首屏证明；自动路径不补刷。
  // 显式安全刷新仍使用原 deferred intent / fuse，complete 仅在活配置会话下确认。
  if (changeInfo.status === 'loading' && changeInfo.url) {
    const navigation=observeNavigation(tabId,changeInfo.url);
    const reloadGuard=captureReloadGuard(tabId);
    const current=()=>navigationStateByTab.get(tabId)===navigation&&reloadGuard();
    (async () => {
      try {
        // attachedTabIds is populated before CDP configuration finishes.
        if (!pendingSpoofReloadTabs.has(tabId) && await verifyNavigationProof(tabId,navigation,current)) {
          const latest=await chrome.tabs.get(tabId);
          if(latest.url===changeInfo.url&&(!latest.pendingUrl||latest.pendingUrl===latest.url))await setSpoofReady(tabId, changeInfo.url,()=>current()&&navigation.controlled&&navigation.owner?.configured&&attachmentOwners.get(tabId)===navigation.owner&&attachedTabIds.has(tabId));
        } else {
          await clearSpoofReady(tabId,current);
        }
      } catch (markerError) {}
    })();
  }
  if (changeInfo.status === 'complete') {
    const completingReload = reloadPendingTabs.has(tabId);
    const navigation=navigationStateByTab.get(tabId),reloadGuard=captureReloadGuard(tabId);
    const isCurrent=()=>navigationStateByTab.get(tabId)===navigation&&reloadGuard();
    (async () => {
      try {
        // Finish any mid-load attach before deciding whether this document was protected.
        await (attachingTabs.get(tabId) || Promise.resolve());
        if (!isCurrent() || !await getExtensionEnabled()) return;
        if (!completingReload && reloadPendingTabs.has(tabId)) return;
        reloadPendingTabs.delete(tabId);
        const expectedUrl = pendingSpoofReloadTabs.get(tabId);
        if (expectedUrl) {
          await requestSpoofReload(tabId, expectedUrl);
          return; // Never mark the pre-reload document ready.
        }
        const url = (tab && tab.url) || '';
        if (!url || !isAttachableUrl(url)) return;
        const owner=attachmentOwners.get(tabId);
        const live=()=>isCurrent()&&attachmentOwners.get(tabId)===owner&&!!owner?.configured&&!owner.revoked&&owner.generation===attachmentGeneration&&attachedTabIds.has(tabId);
        if (!live() || !await verifySessionControlsUrl(tabId,url)) {
          await clearSpoofReady(tabId,isCurrent);
          return;
        }
        const siteScope = await getSiteScopeConfig();
        const latest=await chrome.tabs.get(tabId);
        if(latest.status!=='complete'||(latest.pendingUrl||latest.url)!==url||!isCurrent())return;
        if (isUrlInSiteScope(url, siteScope) && (completingReload || await hasSpoofReady(tabId,url))) await setSpoofReady(tabId, url,live);
      } catch (markerError) {}
    })();
  }
  if (changeInfo.status === 'complete' && pendingNativeReloadTabs.has(tabId)) {
    const expectedUrl = pendingNativeReloadTabs.get(tabId);
    pendingNativeReloadTabs.delete(tabId);
    reloadTabIfCommitted(tabId, expectedUrl, { native: true }).catch(error => {
      setDebuggerState(tabId, 'error', error.message);
    });
    return;
  }
  if (changeInfo.status !== 'loading' && !changeInfo.url) return;

  (async () => {
    if (!(await getExtensionEnabled())) return;
    const targetUrl = changeInfo.url || tab.pendingUrl || tab.url;
    await reconcileTabEnvironment(tabId, targetUrl, {
      reloadOnAttach: true,
      reloadOnDetach: true,
      deferReloadOnDetach: Boolean(changeInfo.url)
    });
  })().catch(error => {
    setDebuggerState(tabId, 'error', error.message);
  });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  (async () => {
    if (!(await getExtensionEnabled())) return;
    const tab = await chrome.tabs.get(tabId);
    const targetUrl = tab.pendingUrl || tab.url;
    await reconcileTabEnvironment(tabId, targetUrl, {
      reloadOnAttach: true,
      reloadOnDetach: true
    });
  })().catch(error => {
    setDebuggerState(tabId, 'error', error.message);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  clearTimezoneObservations(tabId);
  navigationStateByTab.delete(tabId);
  expireApplicationTarget(tabId,null).catch(error=>console.warn('Application removal update failed',error.message));
  clearDebuggerTabState(tabId);
  clearSpoofReady(tabId).catch(() => {});
  setTabBlocked(tabId, false).catch(() => {});
  reloadPendingTabs.delete(tabId);
  forgetFallback(tabId);
  reconcilingTabs.delete(tabId);
  pendingNativeReloadTabs.delete(tabId);
  debuggerStateByTab.delete(tabId);
  syncLanguageHeaderRulesFromStorage().catch(error => {
    console.warn('Language header rule cleanup failed:', error.message);
  });
});
