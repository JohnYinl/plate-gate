import { LANGUAGE_LOCAL_HOST_PATTERNS, LANGUAGE_LOCAL_RULE_IDS, LANGUAGE_RULE_ID, LANGUAGE_SESSION_RULE_ID, LEGACY_CONTENT_SCRIPT_IDS, chromeCall } from './platform.js';
import { isUrlInSiteScope, normalizeLanguageConfig, normalizeSiteScopeConfig } from './environment.js';
import { EnvironmentStore, getSiteScopeConfig } from './environment-store.js';

export { clearLanguageHeaderRules, syncLanguageHeaderRulesFromStorage, unregisterSpoofContentScripts };

let languageRuleUpdateQueue = Promise.resolve();

async function removeLanguageHeaderRules() {
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateDynamicRules) return;
  await chromeCall(chrome.declarativeNetRequest.updateDynamicRules.bind(chrome.declarativeNetRequest), {
    removeRuleIds: [LANGUAGE_RULE_ID, ...LANGUAGE_LOCAL_RULE_IDS]
  });
  if (chrome.declarativeNetRequest.updateSessionRules) {
    await chromeCall(chrome.declarativeNetRequest.updateSessionRules.bind(chrome.declarativeNetRequest), {
      removeRuleIds: [LANGUAGE_SESSION_RULE_ID, ...LANGUAGE_LOCAL_RULE_IDS]
    });
  }
}

async function unregisterSpoofContentScripts() {
  if (!chrome.scripting || !chrome.scripting.unregisterContentScripts) return;
  try {
    await chromeCall(chrome.scripting.unregisterContentScripts.bind(chrome.scripting), {
      ids: LEGACY_CONTENT_SCRIPT_IDS
    });
  } catch (error) {
    if (!/non[- ]?existent|not found|does not exist/i.test(error.message)) {
      console.warn('Content script unregister failed:', error.message);
    }
  }
}

// Read the browser preference in the extension worker, never a CDP-spoofed page.
// Mirror net::HttpUtil::ExpandLanguageList / GenerateAcceptLanguageHeader.
// This restores preference semantics; reduced-language experiments/other extensions
// can make an unmodified wire header differ from this full preference list.
async function getNativeAcceptLanguageHeader() {
  const languages = chrome.i18n?.getAcceptLanguages
    ? await chrome.i18n.getAcceptLanguages()
    : [...navigator.languages];
  if (!Array.isArray(languages) || !languages.length) throw new Error('NATIVE_LANGUAGES_UNAVAILABLE');
  const expanded = [];
  const add = language => { if (!expanded.includes(language)) expanded.push(language); };
  for (let i = 0; i < languages.length; i++) {
    const language = languages[i].trim();
    if (!/^[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(language)) throw new Error('INVALID_NATIVE_LANGUAGE');
    add(language);
    const base = language.split('-')[0];
    if (base !== 'x' && base !== 'i' && languages[i + 1]?.split('-')[0] !== base) add(base);
  }
  return expanded.map((language, i) => i ? `${language};q=0.${Math.max(1, 10 - i)}` : language).join(',');
}

async function applyLanguageHeaderRules(config, extensionEnabled = true, siteScopeConfig = null) {
  const normalized = normalizeLanguageConfig(config);
  if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateDynamicRules) {
    return normalized;
  }

  if (!extensionEnabled || !normalized.enabled) {
    await removeLanguageHeaderRules();
    return normalized;
  }

  const siteScope = normalizeSiteScopeConfig(siteScopeConfig || await getSiteScopeConfig());
  const condition = {
    urlFilter: '|http',
    excludedRequestDomains: [...siteScope.excludedDomains],
    resourceTypes: [
      'main_frame',
      'sub_frame',
      'xmlhttprequest',
      'script',
      'stylesheet',
      'image',
      'font',
      'other'
    ]
  };
  const rule = {
    id: siteScope.mode === 'custom' ? LANGUAGE_SESSION_RULE_ID : LANGUAGE_RULE_ID,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{
        header: 'Accept-Language',
        operation: 'set',
        value: normalized.acceptLanguage
      }]
    },
    condition
  };

  // An allow cannot undo CDP's tab-wide Accept-Language override. Restore the
  // browser preference before sending private requests (including first navigation).
  // Higher-priority set wins over the public set, without suppressing other headers.
  const nativeAcceptLanguage = await getNativeAcceptLanguageHeader();
  const localRules = LANGUAGE_LOCAL_HOST_PATTERNS.map((host, i) => ({
    id: LANGUAGE_LOCAL_RULE_IDS[i], priority: 2,
    action: {type: 'modifyHeaders', requestHeaders: [
      {header: 'Accept-Language', operation: 'set', value: nativeAcceptLanguage}
    ]},
    condition: {
      regexFilter: String.raw`^https?://([^/?#@]*@)?(${host})(:[0-9]+)?/`,
      isUrlFilterCaseSensitive: false,
      excludedRequestDomains: condition.excludedRequestDomains,
      resourceTypes: condition.resourceTypes
    }
  }));
  const dnr = chrome.declarativeNetRequest;
  const custom = siteScope.mode === 'custom';
  let addRules = [rule, ...localRules];
  if (custom) {
    const tabs = await chrome.tabs.query({});
    const tabIds = tabs
      .filter(tab => Number.isInteger(tab.id) && isUrlInSiteScope(tab.pendingUrl || tab.url, siteScope))
      .map(tab => tab.id);
    if (!dnr.updateSessionRules) throw new Error('LANGUAGE_SESSION_RULES_UNAVAILABLE');
    rule.condition = { ...condition, tabIds };
    for (const localRule of localRules) localRule.condition.tabIds = tabIds;
    if (!tabIds.length) addRules = [];
  }

  // Construct everything (including native preferences and tab scope) before any
  // write. Each DNR call is atomic only within its own ruleset: failed replacement
  // leaves its old public AND priority-2 private restore rules intact.
  const targetMethod = custom ? 'updateSessionRules' : 'updateDynamicRules';
  const sourceMethod = custom ? 'updateDynamicRules' : 'updateSessionRules';
  await chromeCall(dnr[targetMethod].bind(dnr), {
    removeRuleIds: [custom ? LANGUAGE_SESSION_RULE_ID : LANGUAGE_RULE_ID, ...LANGUAGE_LOCAL_RULE_IDS],
    addRules
  });
  // There is no cross-set transaction. Install target protection before removing
  // origin. If cleanup fails, retain both sets rather than risking a protection
  // gap with a second fallible rollback. Report incomplete application to callers;
  // the old scope may still apply. A later explicit apply/off can reconcile it.
  if (dnr[sourceMethod]) {
    try {
      await chromeCall(dnr[sourceMethod].bind(dnr), {
        removeRuleIds: [custom ? LANGUAGE_RULE_ID : LANGUAGE_SESSION_RULE_ID, ...LANGUAGE_LOCAL_RULE_IDS]
      });
    } catch (error) {
      throw new Error(`LANGUAGE_RULE_SWITCH_INCOMPLETE: target installed; previous rules retained; ${error.message}`);
    }
  }
  return normalized;
}

// Serialize all browser rule writes, including disable. Queue at most one
// not-yet-started storage refresh per burst. A change during I/O always
// receives its own trailing refresh, and an explicit clear is a barrier.
let queuedHeaderRefresh = null;
function enqueueHeaderUpdate(task) {
  const next = languageRuleUpdateQueue.catch(() => {}).then(task);
  languageRuleUpdateQueue = next;
  return next;
}

function clearLanguageHeaderRules() {
  queuedHeaderRefresh = null;
  return enqueueHeaderUpdate(removeLanguageHeaderRules);
}

function syncLanguageHeaderRulesFromStorage() {
  if (queuedHeaderRefresh) return queuedHeaderRefresh;
  const task = enqueueHeaderUpdate(async () => {
    if (queuedHeaderRefresh === task) queuedHeaderRefresh = null;
    const {languageConfig, enabled, siteScopeConfig} = await EnvironmentStore.read();
    return applyLanguageHeaderRules(languageConfig, enabled, siteScopeConfig);
  });
  queuedHeaderRefresh = task;
  return task;
}
