import { clearFallback, refreshFallbacks } from './fallback.js';
import { attachedTabIds, clearDebuggerTabState, detachDebuggerTab, ensureDebuggerAttached, reconcilingTabs, setDebuggerState } from './sessions.js';
import { EnvironmentStore, getSiteScopeConfig } from './environment-store.js';
import { configureDebuggerSession, hasOwnDebuggerSession, readNativeIdentity } from './native-commands.js';
import { isAttachableUrl, isUrlInSiteScope } from './environment.js';
import { syncLanguageHeaderRulesFromStorage } from './language-rules.js';
import { captureReloadGuard, pendingNativeReloadTabs, reloadTabIfCommitted, requestSpoofReload } from './site-navigation.js';
import { isConfigReloadDeferred } from '../configuration.js';
import { childSessionsByTab, syncExistingChild } from './child-sessions.js';

export { attachEligibleTabs, reconcileTabEnvironment, refreshDebuggerEnvironment };

async function reconcileTabEnvironment(tabId, targetUrl, options = {}) {
  const previous = reconcilingTabs.get(tabId) || Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    // onRemoved cancels the queue. A late onDetach may also have queued
    // work after removal, so confirm the tab before allocating another guard.
    const stale = {status:'stale',message:'标签页已关闭'};
    if (!reconcilingTabs.has(tabId)) return stale;
    const siteScope = options.siteScope || await getSiteScopeConfig();
    const attached = attachedTabIds.has(tabId) || await hasOwnDebuggerSession(tabId);

    if (!reconcilingTabs.has(tabId)) return stale;
    if (!isAttachableUrl(targetUrl)) {
      await clearFallback(tabId);
      if (attached) await detachDebuggerTab(tabId);
      return setDebuggerState(tabId, 'unsupported', '当前页面不支持统一环境模式');
    }

    if (!options.skipHeaderSync) {
      await syncLanguageHeaderRulesFromStorage();
    }
    if (!reconcilingTabs.has(tabId)) return stale;
    const live = await chrome.tabs.get(tabId).catch(() => null);
    if (!live || !reconcilingTabs.has(tabId)) return stale;
    if (isUrlInSiteScope(targetUrl, siteScope)) {
      pendingNativeReloadTabs.delete(tabId);
      return ensureDebuggerAttached(tabId, {
        url: targetUrl,
        siteScope,
        reloadOnAttach: options.reloadOnAttach !== false
      });
    }

    await clearFallback(tabId);
    if (attached) {
      await detachDebuggerTab(tabId);
      if (options.reloadOnDetach !== false) {
        // Detach may finish after complete: try now, defer only if still loading.
        await reloadTabIfCommitted(tabId, targetUrl, {
          native: true,
          onDeferred: () => pendingNativeReloadTabs.set(tabId, targetUrl)
        });
      }
    }
    return setDebuggerState(tabId, 'excluded', '当前域名未启用隐藏');
  }).finally(() => {
    if (reconcilingTabs.get(tabId) === task) {
      reconcilingTabs.delete(tabId);
    }
  });

  reconcilingTabs.set(tabId, task);
  return task;
}

async function attachEligibleTabs(reloadOnAttach = false, {headersReady=false} = {}) {
  const siteScope = await getSiteScopeConfig();
  if (!headersReady) await syncLanguageHeaderRulesFromStorage();
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    const targetUrl = tab.pendingUrl || tab.url;
    if (Number.isInteger(tab.id) && isAttachableUrl(targetUrl)) {
      await reconcileTabEnvironment(tab.id, targetUrl, {
        siteScope,
        reloadOnAttach,
        reloadOnDetach: false,
        skipHeaderSync: true
      });
    }
  }
}

async function refreshDebuggerEnvironment(options = {}) {
  await refreshFallbacks();
  let refreshed = 0;
  const refreshFailures = [];

  for (const tabId of [...attachedTabIds]) {
    const isCurrent = captureReloadGuard(tabId);
    try {
      const session = { tabId };
      // v1.8.0：种子按各 tab 的站点分别取，不再全局共用一份抖动
      const refreshTab = await chrome.tabs.get(tabId);
      const expectedUrl = refreshTab.pendingUrl || refreshTab.url;
      const {profile,active,snapshot} = await EnvironmentStore.forUrl(expectedUrl);
      if (!active || refreshTab.url !== expectedUrl) continue;
      const identity = await readNativeIdentity(tabId, session);
      await EnvironmentStore.assertCurrent(snapshot);
      const live = await chrome.tabs.get(tabId);
      if (!isCurrent() || !attachedTabIds.has(tabId) || live.url !== expectedUrl || (live.pendingUrl && live.pendingUrl !== expectedUrl)) continue;
      const failures = await configureDebuggerSession(session, profile, identity, {isCurrent});
      const shouldReload = options.reload && !(options.respectSavedNavigation && await isConfigReloadDeferred(tabId,expectedUrl));
      if (!shouldReload || failures.length) {
        const childSessions = childSessionsByTab.get(tabId) || new Set();
        for (const sessionId of [...childSessions]) {
          const childFailures = await syncExistingChild(tabId,sessionId,profile,identity,isCurrent);
          failures.push(...childFailures.map(message => `child ${sessionId}: ${message}`));
        }
      }
      // A command failure is not a detach. Keep the live session for explicit retry,
      // but never reload a document under a known partially applied environment.
      if (failures.length) throw Error(failures.join(' | '));
      if (shouldReload) await requestSpoofReload(tabId, expectedUrl, isCurrent);
      setDebuggerState(tabId, 'attached', '统一环境已附加');
      refreshed += 1;
    } catch (error) {
      if (error.staleAttachment || !isCurrent()) continue;
      console.warn(`Environment refresh failed for tab ${tabId}:`, error.message);
      if (!await hasOwnDebuggerSession(tabId)) clearDebuggerTabState(tabId);
      setDebuggerState(tabId, 'error', error.message);
      refreshFailures.push({tabId, message:error.message});
    }
  }

  if (refreshFailures.length) throw Object.assign(Error('CDP 环境应用失败；请主动应用重试'), {refreshFailures});
  return refreshed;
}
