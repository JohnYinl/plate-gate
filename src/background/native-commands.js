import { applyTimezoneNative, forgetTimezoneRuntime } from '../timezone-runtime.js';
import { nativeIdentityByTab } from './sessions.js';
import { debuggerSendCommand } from './child-sessions.js';
import { DEBUGGER_TARGET_FILTER, GEOLOCATION_INAPPLICABLE_TARGET_TYPES } from './platform.js';

export { browserTrustRestriction, configureDebuggerSession, forgetNativeOverrides, hasOwnDebuggerSession, nativeOverrideState, overrideSessionKey, readNativeIdentity, sendNativeCommand, verifySessionControlsUrl };

// Trust is a property of this extension transport, not a tab or a frame.
// Cache only Chromium's exact trusted-client refusal; never cache transient errors.
const trustedOverrideRefusals = new Map();
const nativeOverrideState = new Map();
const TRUSTED_OVERRIDE_METHODS = new Map([
  ['Emulation.setTimezoneOverride', 'Timezone'],
  ['Emulation.setLocaleOverride', 'Locale']
]);
function overrideSessionKey(session) {
  return `${session.targetId ? 'target:' + session.targetId : 'tab:' + session.tabId}/${session.sessionId || 'root'}`;
}
function forgetNativeOverrides(session) {
  forgetTimezoneRuntime(session);
  const key = overrideSessionKey(session);
  nativeOverrideState.delete(key);
  if (!session.sessionId) {
    const prefix = key.slice(0, key.lastIndexOf('/') + 1);
    for (const candidate of nativeOverrideState.keys()) if (candidate.startsWith(prefix)) nativeOverrideState.delete(candidate);
  }
}
function browserTrustRestriction(state) {
  const failures = state?.failures?.length ? state.failures : String(state?.message || '').split(' | ');
  const relevant = failures.filter(message => message.includes('BROWSER_TRUST_RESTRICTED:'));
  return {
    restricted: relevant.length > 0,
    only: relevant.length > 0 && relevant.length === failures.length,
    locale: relevant.some(message => message.includes('Emulation.setLocaleOverride')),
    timezone: relevant.some(message => message.includes('Emulation.setTimezoneOverride'))
  };
}

function sendNativeCommand(session, method, params = {}) {
  const field = method === 'Emulation.setTimezoneOverride' ? 'timezoneId' : 'locale';
  const known = nativeOverrideState.get(overrideSessionKey(session));
  if (TRUSTED_OVERRIDE_METHODS.has(method)) {
    // Only a fresh session or an acknowledged successful clear proves no override.
    // Recovered sessions after worker restart remain unknown and must attempt clear.
    if (trustedOverrideRefusals.has(method) && params[field] === '' && known?.[method] === false) return Promise.resolve({});
    if (trustedOverrideRefusals.has(method)) return Promise.reject(new Error(trustedOverrideRefusals.get(method)));
  }
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand(session, method, params, (result) => {
      const error = chrome.runtime.lastError;
      if (error) {
        let message = error.message;
        if (TRUSTED_OVERRIDE_METHODS.has(method)) {
          let detail = message;
          try { const parsed = JSON.parse(message); if (parsed.code === -32000) detail = parsed.message; } catch {}
          if (detail === `${TRUSTED_OVERRIDE_METHODS.get(method)} override is only available to trusted clients`) {
            message = `BROWSER_TRUST_RESTRICTED: ${method}：浏览器禁止普通扩展使用此原生覆盖；重新附加或主动应用无法解除。`;
            trustedOverrideRefusals.set(method, message);
            // Refusal has no side effect. A proven fresh/cleared session needs no
            // reset; an active or recovered unknown session must still fail.
            if (params[field] === '' && known?.[method] === false && nativeOverrideState.get(overrideSessionKey(session)) === known) {
              resolve({});
              return;
            }
          }
        }
        reject(new Error(message));
        return;
      }
      if (TRUSTED_OVERRIDE_METHODS.has(method)) {
        const current = nativeOverrideState.get(overrideSessionKey(session));
        // Do not resurrect a detached/replaced session with a late callback.
        if (current && current === known) current[method] = params[field] !== '';
      }
      resolve(result || {});
    });
  });
}

async function readNativeIdentity(tabId, session) {
  if (nativeIdentityByTab.has(tabId)) {
    return nativeIdentityByTab.get(tabId);
  }

  const fallback = {
    userAgent: navigator.userAgent,
    platform: navigator.platform || '',
    userAgentMetadata: null
  };

  try {
    const response = await debuggerSendCommand(session, 'Runtime.evaluate', {
      expression: `(async () => {
        const uaData = navigator.userAgentData;
        let high = {};
        if (uaData && typeof uaData.getHighEntropyValues === 'function') {
          try {
            high = await uaData.getHighEntropyValues([
              'architecture',
              'bitness',
              'formFactors',
              'fullVersionList',
              'model',
              'platformVersion',
              'uaFullVersion',
              'wow64'
            ]);
          } catch (error) {}
        }
        return {
          userAgent: navigator.userAgent,
          platform: navigator.platform || '',
          userAgentMetadata: uaData ? {
            brands: Array.isArray(uaData.brands) ? uaData.brands : [],
            fullVersionList: Array.isArray(high.fullVersionList) ? high.fullVersionList : [],
            fullVersion: high.uaFullVersion || '',
            platform: uaData.platform || '',
            platformVersion: high.platformVersion || '',
            architecture: high.architecture || '',
            model: high.model || '',
            mobile: Boolean(uaData.mobile),
            bitness: high.bitness || '',
            wow64: Boolean(high.wow64),
            formFactors: Array.isArray(high.formFactors) ? high.formFactors : []
          } : null
        };
      })()`,
      awaitPromise: true,
      returnByValue: true
    });
    const value = response && response.result ? response.result.value : null;
    if (value && value.userAgent) {
      nativeIdentityByTab.set(tabId, value);
      return value;
    }
  } catch (error) {
    console.warn(`Native identity read failed for tab ${tabId}:`, error.message);
  }

  nativeIdentityByTab.set(tabId, fallback);
  return fallback;
}

async function sendEnvironmentCommand(session, method, params, failures) {
  try {
    await debuggerSendCommand(session, method, params);
    return true;
  } catch (error) {
    // 目标属其他扩展时的 Chrome 拒绝：非致命，仅告警，不写入 failures 污染状态
    if (/chrome-extension:\/\/|cannot access/i.test(error.message)) {
      console.warn(`${method} skipped (foreign target):`, error.message);
      return false;
    }
    failures.push(`${method}: ${error.message}`);
    return false;
  }
}

function normalizeLocaleForComparison(locale) {
  const normalized = String(locale || '').trim().replace(/_/g, '-');
  if (!normalized) return '';
  try {
    return Intl.getCanonicalLocales(normalized)[0].toLowerCase();
  } catch (error) {
    return normalized.toLowerCase();
  }
}

async function sendLocaleOverride(session, locale, failures, check = () => {}) {
  check();
  try {
    await debuggerSendCommand(session, 'Emulation.setLocaleOverride', { locale });
    return true;
  } catch (error) {
    check(); // A late locale error must not start verification on a new owner.
    if (!/another locale override is already in effect/i.test(error.message)) {
      failures.push(`Emulation.setLocaleOverride: ${error.message}`);
      return false;
    }

    try {
      const response = await debuggerSendCommand(session, 'Runtime.evaluate', {
        expression: 'Intl.DateTimeFormat().resolvedOptions().locale',
        returnByValue: true
      });
      const actualLocale = response && response.result ? response.result.value : '';
      if (normalizeLocaleForComparison(actualLocale) === normalizeLocaleForComparison(locale)) {
        return true;
      }
      failures.push(
        `Emulation.setLocaleOverride: existing locale ${actualLocale || 'unknown'} does not match ${locale}`
      );
    } catch (verificationError) {
      failures.push(`Emulation.setLocaleOverride: ${error.message}; verification failed: ${verificationError.message}`);
    }
    return false;
  }
}

async function configureDebuggerSession(session, profile, identity, options = {}) {
  const failures = [];
  const check = () => { if (options.isCurrent && !options.isCurrent()) throw Object.assign(Error('附加任务已过期'),{staleAttachment:true}); };
  check();
  if (options.fresh === true) nativeOverrideState.set(overrideSessionKey(session), {
    'Emulation.setTimezoneOverride': false,
    'Emulation.setLocaleOverride': false
  });

  if (options.autoAttach !== false) {
    await sendEnvironmentCommand(session, 'Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
      filter: DEBUGGER_TARGET_FILTER
    }, failures);
  }

  check();
  await applyTimezoneNative(session, profile, failures, check);

  check();
  await sendLocaleOverride(session, profile.locale, failures, check);
  check();

  const userAgentParams = {
    userAgent: identity.userAgent,
    acceptLanguage: profile.browserAcceptLanguage,
    platform: identity.platform
  };
  if (identity.userAgentMetadata) {
    userAgentParams.userAgentMetadata = identity.userAgentMetadata;
  }
  await sendEnvironmentCommand(session, 'Emulation.setUserAgentOverride', userAgentParams, failures);
  check();
  await sendEnvironmentCommand(session, 'Network.setUserAgentOverride', userAgentParams, failures);

  check();
  if (!GEOLOCATION_INAPPLICABLE_TARGET_TYPES.has(options.targetType)) {
    if (profile.location) {
      await sendEnvironmentCommand(session, 'Emulation.setGeolocationOverride', profile.location, failures);
    } else {
      await sendEnvironmentCommand(session, 'Emulation.clearGeolocationOverride', {}, failures);
    }
  }

  check();
  if (options.resume) {
    await sendEnvironmentCommand(session, 'Runtime.runIfWaitingForDebugger', {}, failures);
  }

  check();
  return failures;
}

async function hasOwnDebuggerSession(tabId) {
  try {
    await debuggerSendCommand({ tabId }, 'Runtime.evaluate', {
      expression: 'void 0',
      returnByValue: true
    });
    return true;
  } catch (error) {
    return false;
  }
}

async function verifySessionControlsUrl(tabId, expectedUrl) {
  // 确认调试会话控制的就是 tab 正在显示的页面（防挂到预渲染/过期 target 上）
  try {
    const response = await debuggerSendCommand({ tabId }, 'Runtime.evaluate', {
      expression: 'location.href',
      returnByValue: true
    });
    const actual = response && response.result && typeof response.result.value === 'string' ? response.result.value : '';
    return Boolean(actual) && actual === expectedUrl;
  } catch (error) {
    return false;
  }
}
