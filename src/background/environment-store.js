import { DEFAULT_LANGUAGE_CONFIG, DEFAULT_SITE_SCOPE_CONFIG, DEFAULT_TIMEZONE_CONFIG, EXCLUDED_DOMAINS_KEY, EXTENSION_ENABLED_KEY, LANGUAGE_STORAGE_KEY, MANUAL_LOCATION_KEY, SITE_SCOPE_STORAGE_KEY, TIMEZONE_STORAGE_KEY } from './platform.js';
import { buildProfile, hostnameOf, isUrlInSiteScope, normalizeDomainList, normalizeLanguageConfig, normalizeManualLocationConfig, normalizeSiteScopeConfig, resolveTimezone } from './environment.js';

export { EnvironmentStore, getEnvironmentProfile, getLanguageConfig, getManualLocationConfig, getSiteScopeConfig, getTimezoneState, isTabUrlInSiteScope };

// One storage read per decision. Never persist defaults during worker startup.
// Runtime paths deliberately omit presets, reports and other editor-only data.
const EnvironmentStore = (() => {
  const keys = [
    EXTENSION_ENABLED_KEY, SITE_SCOPE_STORAGE_KEY, EXCLUDED_DOMAINS_KEY,
    MANUAL_LOCATION_KEY, LANGUAGE_STORAGE_KEY, TIMEZONE_STORAGE_KEY,
    'configRevision', 'lastLocation', 'lastIPLocation'
  ];

  function decodeScope(data) {
    const excludedDomains = normalizeDomainList(data[EXCLUDED_DOMAINS_KEY]);
    const siteScopeConfig = {
      ...normalizeSiteScopeConfig(data[SITE_SCOPE_STORAGE_KEY] || DEFAULT_SITE_SCOPE_CONFIG),
      excludedDomains
    };
    return siteScopeConfig;
  }

  async function readScope() {
    return decodeScope(await chrome.storage.local.get([SITE_SCOPE_STORAGE_KEY,EXCLUDED_DOMAINS_KEY]));
  }

  function decode(data) {
    const siteScopeConfig = decodeScope(data);
    const {excludedDomains} = siteScopeConfig;
    const lastIPLocation = data.lastIPLocation || null;
    const timezoneState = resolveTimezone(lastIPLocation, data[TIMEZONE_STORAGE_KEY] || DEFAULT_TIMEZONE_CONFIG);
    return {
      enabled: data[EXTENSION_ENABLED_KEY] !== false,
      revision: data.configRevision || 0,
      lastLocation: data.lastLocation || null,
      lastIPLocation,
      timezoneState,
      timezoneConfig: timezoneState.config,
      languageConfig: normalizeLanguageConfig(data[LANGUAGE_STORAGE_KEY] || DEFAULT_LANGUAGE_CONFIG),
      manualLocationConfig: normalizeManualLocationConfig(data[MANUAL_LOCATION_KEY]),
      siteScopeConfig, excludedDomains
    };
  }

  function resolve(snapshot, url) {
    const host = hostnameOf(url);
    const inScope = isUrlInSiteScope(url, snapshot.siteScopeConfig);
    const profile = buildProfile(snapshot, host, navigator);
    const active = snapshot.enabled && inScope;
    return {
      snapshot, host, inScope, active, profile,
      applicability: {
        enabled: snapshot.enabled, inScope,
        timezone: active && snapshot.timezoneConfig.enabled && !!profile.timezone,
        language: active && snapshot.languageConfig.enabled,
        location: active && !!profile.location
      }
    };
  }

  async function read() {
    return decode(await chrome.storage.local.get(keys));
  }

  async function forUrl(url) {
    return resolve(await read(), url);
  }

  async function assertCurrent(snapshot) {
    const data = await chrome.storage.local.get(['configRevision','lastIPLocation',EXTENSION_ENABLED_KEY]);
    if ((data.configRevision || 0) !== snapshot.revision ||
        (data[EXTENSION_ENABLED_KEY] !== false) !== snapshot.enabled ||
        JSON.stringify(data.lastIPLocation || null) !== JSON.stringify(snapshot.lastIPLocation)) {
      throw Error('时区配置版本已变化，请重新检测');
    }
  }
  return Object.freeze({decode, read, readScope, resolve, forUrl, assertCurrent});
})();

async function getEnvironmentProfile(seedKey) {
  return buildProfile(await EnvironmentStore.read(), seedKey, navigator);
}
async function getSiteScopeConfig() {
  return EnvironmentStore.readScope();
}
async function isTabUrlInSiteScope(url, scope) {
  return isUrlInSiteScope(url, scope || await getSiteScopeConfig());
}
async function getLanguageConfig() {
  return (await EnvironmentStore.read()).languageConfig;
}
async function getManualLocationConfig() {
  return (await EnvironmentStore.read()).manualLocationConfig;
}
async function getTimezoneState() {
  const {timezoneState: state} = await EnvironmentStore.read();
  return {config:state.config, effectiveTimezone:state.timezone, effectiveTimezoneOffset:state.timezoneOffset};
}
