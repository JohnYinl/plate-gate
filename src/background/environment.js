import { DEFAULT_LANGUAGE_CONFIG } from './platform.js';

export { buildProfile, coordinateNumber, hostnameOf, isAttachableUrl, isHostnameUserExcluded, isPrivateOrLocalHostname, isUrlInSiteScope, normalizeDomainList, normalizeLanguageConfig, normalizeManualLocationConfig, normalizeSiteScopeConfig, normalizeTimezoneConfig, resolveTimezone };

// Pure input normalization and site rules. No browser API or storage access.
function normalizeLanguageConfig(config = {}) {
  let languages = Array.isArray(config.languages) ? [...config.languages] : config.languages;
  if (typeof languages === 'string') {
    languages = languages.split(',').map(item => item.trim()).filter(Boolean);
  }
  if (!Array.isArray(languages) || languages.length === 0) {
    languages = [...DEFAULT_LANGUAGE_CONFIG.languages];
  }

  const language = String(config.language || languages[0] || DEFAULT_LANGUAGE_CONFIG.language).trim();
  if (!languages.includes(language)) {
    languages.unshift(language);
  }

  const acceptLanguage = String(config.acceptLanguage || '').trim()
    || languages.map((item, index) => index === 0 ? item : `${item};q=${Math.max(0.1, 1 - index * 0.1).toFixed(1)}`).join(',');

  return {
    enabled: config.enabled !== false,
    language,
    languages,
    acceptLanguage
  };
}

function normalizeTimezoneConfig(config = {}) {
  const mode = config.mode === 'manual' ? 'manual' : 'auto';
  const timezone = String(config.timezone || '').trim();

  return {
    enabled: config.enabled !== false,
    mode,
    timezone,
    nativeEnhancement: config.nativeEnhancement === true
  };
}

function normalizeDomainEntry(value) {
  let input = String(value || '').trim().toLowerCase();
  if (!input) return '';

  input = input.replace(/^([a-z][a-z\d+.-]*:\/\/)\*\./i, '$1');
  input = input.replace(/^\*\./, '').replace(/^\./, '');
  try {
    const parsed = new URL(input.includes('://') ? input : `http://${input}`);
    return parsed.hostname.toLowerCase().replace(/\.$/, '');
  } catch (error) {
    return '';
  }
}

function normalizeDomainList(value) {
  let domains = value;
  if (typeof domains === 'string') {
    domains = domains.split(/[\s,]+/);
  }
  if (!Array.isArray(domains)) {
    domains = [];
  }
  return [...new Set(domains.map(normalizeDomainEntry).filter(Boolean))];
}

function normalizeSiteScopeConfig(config = {}) {
  return {
    mode: config.mode === 'custom' ? 'custom' : 'all',
    domains: normalizeDomainList(config.domains),
    // v1.9.0：用户自主排除名单（广告拦截式白名单），随站点范围配置一并传递
    excludedDomains: normalizeDomainList(config.excludedDomains)
  };
}

function coordinateNumber(value) {
  return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) ? Number(value) : NaN;
}
function normalizeManualLocationConfig(config = {}) {
  const latitude = coordinateNumber(config.latitude);
  const longitude = coordinateNumber(config.longitude);
  const valid = Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  return {
    enabled: Boolean(config.enabled) && valid,
    latitude: valid ? latitude : null,
    longitude: valid ? longitude : null
  };
}

function resolveTimezone(location, config = {}) {
  const normalized = normalizeTimezoneConfig(config);
  if (!normalized.enabled) {
    return {
      config: normalized,
      timezone: null,
      timezoneOffset: null
    };
  }

  if (normalized.mode === 'manual' && normalized.timezone) {
    return {
      config: normalized,
      timezone: normalized.timezone,
      timezoneOffset: null
    };
  }

  return {
    config: normalized,
    timezone: location && location.timezone ? location.timezone : null,
    timezoneOffset: location && Number.isFinite(coordinateNumber(location.timezoneOffset))
      ? Number(location.timezoneOffset)
      : null
  };
}

function isAttachableUrl(url) {
  return /^https?:\/\//i.test(String(url || ''));
}

// v1.8.1：局域网/本机地址永不伪装——NAS、路由器等内网页面不走代理出口，
// 伪装零收益，只有时区偏移/调试器附加干扰登录的代价（实案：DSM 登录失败）。
function isPrivateOrLocalHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  // v1.9.2：IPv6 内网段——ULA fc00::/7（fc/fd 开头）与链路本地 fe80::/10（fe8-feb）
  const bare = host.replace(/^\[|\]$/g, '');
  if (bare === '::1' || bare === '::' || /^(fc|fd)[0-9a-f]{0,2}:/i.test(bare) || /^fe[89ab][0-9a-f]:/i.test(bare)) return true;
  if (host === 'localhost' || host === '::1' || host === '[::1]' || host === '0.0.0.0') return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.lan')
    || host.endsWith('.internal') || host.endsWith('.home') || host.endsWith('.corp')) return true;
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 0 || a === 10 || a === 127
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254);
}

// v1.9.0：用户排除名单命中判定（exact 或子域名）
function isHostnameUserExcluded(hostname, excludedDomains) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || !Array.isArray(excludedDomains)) return false;
  return excludedDomains.some(domain => host === domain || host.endsWith(`.${domain}`));
}

function isUrlInSiteScope(url, config) {
  if (!isAttachableUrl(url)) return false;

  const normalized = normalizeSiteScopeConfig(config);
  if (normalized.mode === 'all') {
    // v1.8.1：全站点模式同样排除局域网/本机地址；URL 解析失败保持原语义不阻断
    // v1.9.0：全站点模式同样尊重用户排除名单
    try {
      const hostname = new URL(url).hostname;
      if (isPrivateOrLocalHostname(hostname)) return false;
      if (isHostnameUserExcluded(hostname, normalized.excludedDomains)) return false;
    } catch (error) {}
    return true;
  }

  try {
    const hostname = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
    if (isPrivateOrLocalHostname(hostname)) return false;
    if (isHostnameUserExcluded(hostname, normalized.excludedDomains)) return false;
    return normalized.domains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch (error) {
    return false;
  }
}

function languageToLocale(language) {
  return String(language || '').replace(/-/g, '_');
}

// Deterministic site offsets preserve coordinates across reloads.
// 画像 = 一个稳定的"家"，而不是飘来飘去的幽灵。FNV-1a 哈希，自包含可注入。
function seededGeoJitter(seedStr) {
  const fnv = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0) / 4294967296; // [0,1)
  };
  const seed = String(seedStr || 'default');
  return {
    dLat: (fnv(seed + '|lat') - 0.5) * 0.0002,   // ±10 米，站点内恒定
    dLng: (fnv(seed + '|lng') - 0.5) * 0.0002
  };
}

function hostnameOf(url) {
  try { return new URL(url).hostname || ''; } catch (e) { return ''; }
}

function buildProfile(snapshot, seedKey, navigator) {
  const {manualLocationConfig:manualLocation, lastIPLocation:ipLocation, languageConfig, timezoneState} = snapshot;
  const effectiveLocation = manualLocation.enabled ? manualLocation : ipLocation;
  const nativeLanguages = Array.isArray(navigator.languages) && navigator.languages.length
    ? [...navigator.languages]
    : [navigator.language || DEFAULT_LANGUAGE_CONFIG.language];
  const languages = languageConfig.enabled ? languageConfig.languages : nativeLanguages;
  const language = languages[0] || navigator.language || DEFAULT_LANGUAGE_CONFIG.language;
  const latitude = coordinateNumber(effectiveLocation && effectiveLocation.latitude);
  const longitude = coordinateNumber(effectiveLocation && effectiveLocation.longitude);
  const hasLocation = Number.isFinite(latitude) && Number.isFinite(longitude);

  return {
    language,
    languages,
    browserAcceptLanguage: languageConfig.enabled ? languages.join(',') : '',
    revision:snapshot.revision,
    locale: languageConfig.enabled ? languageToLocale(language) : '',
    timezone: timezoneState.timezone || '',
    nativeTimezoneEnhancement: snapshot.timezoneConfig.nativeEnhancement,
    location: hasLocation
      ? (() => {
          const j = seededGeoJitter(seedKey);
          return {
            // Clamp only at the geographic boundary; seed/amplitude and ordinary
            // site offsets stay unchanged. No wrap across the opposite pole/date line.
            latitude: Math.max(-90, Math.min(90, latitude + j.dLat)),
            longitude: Math.max(-180, Math.min(180, longitude + j.dLng)),
            accuracy: 50
          };
        })()
      : null,
    country: snapshot.lastLocation?.country || null
  };
}
