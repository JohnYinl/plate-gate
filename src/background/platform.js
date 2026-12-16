export { ALARM_NAME, DEBUGGER_PROTOCOL_VERSION, DEBUGGER_TARGET_FILTER, DEFAULT_LANGUAGE_CONFIG, DEFAULT_SITE_SCOPE_CONFIG, DEFAULT_TIMEZONE_CONFIG, DEFAULT_WEBRTC_CONFIG, EXCLUDED_DOMAINS_KEY, EXTENSION_ENABLED_KEY, GEOLOCATION_INAPPLICABLE_TARGET_TYPES, GEO_API_URLS, LANGUAGE_LOCAL_HOST_PATTERNS, LANGUAGE_LOCAL_RULE_IDS, LANGUAGE_RULE_ID, LANGUAGE_SESSION_RULE_ID, LANGUAGE_STORAGE_KEY, LEGACY_CONTENT_SCRIPT_IDS, MANUAL_LOCATION_KEY, SITE_SCOPE_STORAGE_KEY, TIMEZONE_STORAGE_KEY, WEBRTC_POLICY_VALUES, WEBRTC_STORAGE_KEY, chromeCall, getExtensionEnabled };

const GEO_API_URLS = [
  'https://ipwho.is/',
  'https://ipapi.co/json/',
  'https://ipinfo.io/json'
];
const ALARM_NAME = 'updateGeoAlarm';
const LANGUAGE_STORAGE_KEY = 'languageConfig';
const WEBRTC_STORAGE_KEY = 'webRtcConfig';
const TIMEZONE_STORAGE_KEY = 'timezoneConfig';
const SITE_SCOPE_STORAGE_KEY = 'siteScopeConfig';
const EXCLUDED_DOMAINS_KEY = 'excludedDomains';
const MANUAL_LOCATION_KEY = 'manualLocationConfig';
const EXTENSION_ENABLED_KEY = 'extensionEnabled';
const LANGUAGE_RULE_ID = 1001;
const LANGUAGE_SESSION_RULE_ID = 1002;
const LANGUAGE_LOCAL_RULE_IDS = [1003, 1004, 1005];
// RE2 URL-host patterns mirror isPrivateOrLocalHostname on canonical HTTP URLs.
// Split by family to keep each compiled regex small. No lookaround or CIDR domains.
const LANGUAGE_LOCAL_HOST_PATTERNS = [
  String.raw`(0|10|127)\.[0-9]+\.[0-9]+\.[0-9]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]+\.[0-9]+|192\.168\.[0-9]+\.[0-9]+|169\.254\.[0-9]+\.[0-9]+`,
  String.raw`\[(::1?|f[cd][0-9a-f]{0,2}:[0-9a-f:]*|fe[89ab][0-9a-f]:[0-9a-f:]*)\]`,
  String.raw`(localhost|[^/?#:@]+\.(localhost|local|lan|internal|home|corp))\.?`
];
const LEGACY_CONTENT_SCRIPT_IDS = ['ipgeo-main-spoof', 'ipgeo-bridge'];
const DEBUGGER_PROTOCOL_VERSION = '1.3';
// Geolocation is exposed to Window, not WorkerGlobalScope. Unknown targets
// remain strict: never suppress a real page/iframe capability failure.
const GEOLOCATION_INAPPLICABLE_TARGET_TYPES = new Set(['worker', 'shared_worker', 'service_worker']);
const DEBUGGER_TARGET_FILTER = [
  { type: 'iframe', exclude: false },
  { type: 'worker', exclude: false },
  { exclude: true }
];

const DEFAULT_LANGUAGE_CONFIG = {
  enabled: false,   // 默认不伪装语言：跟随浏览器原生（用户策略 = zh-CN），避免静默回退 en-US
  language: 'en-US',
  languages: ['en-US', 'en'],
  acceptLanguage: 'en-US,en;q=0.9'
};
const DEFAULT_TIMEZONE_CONFIG = {
  enabled: true,
  mode: 'auto',
  timezone: '',
  nativeEnhancement: false
};
const DEFAULT_SITE_SCOPE_CONFIG = {
  mode: 'all',
  domains: [],
  excludedDomains: []
};
const DEFAULT_WEBRTC_CONFIG = {
  globalMode: 'off'
};
const WEBRTC_POLICY_VALUES = {
  strict: 'disable_non_proxied_udp',
  compatible: 'default_public_interface_only',
  off: null
};

function chromeCall(fn, ...args) {
  return new Promise((resolve, reject) => {
    fn(...args, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(new Error(error.message));
      else resolve();
    });
  });
}

async function getExtensionEnabled() {
  const data = await chrome.storage.local.get(EXTENSION_ENABLED_KEY);
  return data[EXTENSION_ENABLED_KEY] !== false;
}
