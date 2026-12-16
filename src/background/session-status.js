import { EnvironmentStore, getEnvironmentProfile } from './environment-store.js';
import { isAttachableUrl, isHostnameUserExcluded, isPrivateOrLocalHostname } from './environment.js';
import { fallbackSpoofTabs, fallbackDetails } from './fallback.js';
import { getWorkerCleanupState, readWorkerControl } from './workers.js';
import { attachedTabIds, debuggerStateByTab } from './sessions.js';
import { browserTrustRestriction, hasOwnDebuggerSession } from './native-commands.js';
import { hasSpoofReady } from './site-navigation.js';
import { getTimezoneRuntimeStatus } from '../timezone-runtime.js';

export { getEnvironmentStatus };

async function getEnvironmentStatus(tabId, context, knownTab) {
  if (!Number.isInteger(tabId)) {
    return {
      status: 'unsupported',
      message: '未找到当前标签页',
      profile: await getEnvironmentProfile()
    };
  }

  const tab = knownTab || await chrome.tabs.get(tabId);
  const targetUrl = tab.pendingUrl || tab.url;
  const {snapshot,profile,inScope} = context || await EnvironmentStore.forUrl(targetUrl);
  if (isAttachableUrl(targetUrl) && !inScope) {
    let excludedMessage = '当前域名未启用隐藏';
    try {
      const statusHost = new URL(targetUrl).hostname;
      if (isPrivateOrLocalHostname(statusHost)) {
        excludedMessage = '局域网/本机地址不伪装';
      } else {
        const statusScope = snapshot.siteScopeConfig;
        if (isHostnameUserExcluded(statusHost, statusScope.excludedDomains)) {
          excludedMessage = '该站点已被你排除（不伪装）';
        }
      }
    } catch (error) {}
    return {
      status: 'excluded',
      message: excludedMessage,
      attached: false,
      mode: fallbackSpoofTabs.has(tabId) ? 'fallback' : 'none',
      workerControl: await readWorkerControl(),
    workerCleanup: getWorkerCleanupState(tabId),
      profile
    };
  }

  // A status read may finish after onDetach. Never resurrect a session from a probe.
  const restricted=debuggerStateByTab.get(tabId)?.status==='restricted';
  const attached = !restricted && (attachedTabIds.has(tabId) || await hasOwnDebuggerSession(tabId));
  const state = debuggerStateByTab.get(tabId) || {
    status: attached ? 'attached' : 'detached',
    message: attached ? '统一环境已附加' : '统一环境未附加'
  };

  const ready = attached && await hasSpoofReady(tabId,targetUrl);
  return {
    ...state,
    fallbackApplied: !attached&&fallbackDetails.has(tabId)?{location:fallbackDetails.get(tabId).location,language:fallbackDetails.get(tabId).language}:null,
    timezoneRuntime: await getTimezoneRuntimeStatus(tabId,snapshot),
    browserRestriction: browserTrustRestriction(state),
    firstLoad: {state:ready?'controlled':'unconfirmed',message:ready?'已存在受控加载前提；仍非网站首请求或实值测量':'首次加载环境未确认 / 可能已缓存原值，请主动应用'},
    attached,
    workerControl: await readWorkerControl(),
    workerCleanup: getWorkerCleanupState(tabId),
    mode: attached ? 'cdp' : (fallbackSpoofTabs.has(tabId) ? 'fallback' : 'none'),
    fallback: fallbackSpoofTabs.has(tabId),
    profile
  };
}
