export { RegionStatus };

// Pure projection. Connection, delivery and measurement are independent.
// Nothing in this model reads browser APIs, DOM state or diagnostic text.
const RegionStatus = (() => {
  function connection(s, enabled) {
    if (!enabled) return s.workerCleanup?.unconfirmedCount ? 'CLEANUP' : 'OFF';
    if (s.privateHost) return 'LOCAL';
    if (s.excludedRules?.length) return 'EXCLUDED';
    if (s.inScope === false) return 'OUTSIDE';
    if (s.browserRestriction?.restricted) return s.browserRestriction.only ? 'LIMITED' : 'LIMITED_ERROR';
    if (s.mode === 'fallback') return 'FALLBACK';
    if (s.status === 'restricted') return 'RESTRICTED';
    if (['error','blocked'].includes(s.status)) return 'BLOCKED';
    if (s.failures?.length) return 'PARTIAL';
    if (s.status === 'attaching') return 'CONNECTING';
    if (s.status === 'stale') return 'STALE';
    return s.mode === 'cdp' ? 'CONNECTED' : 'DISCONNECTED';
  }

  function project(s, saved) {
    const enabled = !!saved.enabled && s.enabled !== false;
    const applicable = enabled && !s.privateHost && !s.excludedRules?.length && s.inScope !== false;
    const tz = s.timezoneRuntime;
    const stale = tz?.revision != null && saved.revision != null && tz.revision !== saved.revision;
    const timezone = !applicable || !saved.config.timezoneConfig.enabled ? 'OFF'
      : stale ? 'STALE' : tz?.mode === 'js' ? 'SCRIPT' : tz?.mode === 'engine' ? 'ENGINE' : 'WAITING';
    return {
      connection: connection(s,enabled), timezone,
      repair: applicable && !s.browserRestriction?.only,
      firstLoadUnknown: applicable && s.firstLoad?.state === 'unconfirmed' && !s.browserRestriction?.restricted,
      enhancementWarning: timezone !== 'OFF' && !stale && !!tz?.warnings?.length
    };
  }

  function measurement(result,key,saved,state) {
    const common = saved.enabled && state?.inScope !== false && !state?.privateHost && !state?.excludedRules?.length;
    const enabled = {
      timezone: saved.config.timezoneConfig.enabled && !!result.configured.timezone,
      language: saved.config.languageConfig.enabled,
      location: !!result.configured.location
    };
    if (!(result.applicability?.[key] ?? (common && enabled[key]))) return 'INAPPLICABLE';
    let match = result.matches[key];
    if (key === 'language') {
      const list = result.matches.languages;
      match = match == null || list == null ? null : match && list;
    }
    if (key === 'location' && match === undefined && result.actual.geolocation.status === 'success' && result.configured.location) {
      const actual = result.actual.geolocation, expected = result.configured.location;
      const tolerance = result.comparison?.location?.toleranceDegrees ?? 0.001;
      match = Math.abs(actual.latitude-expected.latitude) <= tolerance && Math.abs(actual.longitude-expected.longitude) <= tolerance;
    }
    return match == null ? 'UNKNOWN' : match ? 'MATCH' : 'MISMATCH';
  }
  return Object.freeze({project,measurement});
})();
