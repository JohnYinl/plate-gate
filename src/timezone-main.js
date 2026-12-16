/* GeoSpoof Apache-2.0，来源及本地修改见 vendor/geospoof/PROVENANCE.json。自动生成。 */
(()=>{
const __CHROMIUM__=true,__FIREFOX__=false,__SAFARI__=false;const process={env:{EVENT_NAME:"__ipgeo_timezone_settings_v1"}};
const modules={
"src/content/injected/bootstrap.ts":function(exports,require){
"use strict";
exports.seedFromBootstrap=()=>{};
},
"src/content/injected/locale-overrides.ts":function(exports,require){
"use strict";
exports.resolveEffectiveLocales=v=>v; exports.noteInjectedLocale=()=>{}; exports.applyReportedLocale=(self,v)=>v;
},
"src/shared/utils/debug-logger.ts":function(exports,require){
"use strict";
exports.createLogger=()=>({trace(){},debug(){},info(){},warn(){},error(){}});
},
"src/content/injected/settings-listener.ts":function(exports,require){
"use strict";
const hooks=[]; exports.onSettingsApplied=fn=>hooks.push(fn);exports.notify=()=>{for(const fn of hooks)fn();};
},
"src/content/injected/state.ts":function(exports,require){
"use strict";
const {decideNativeFractionalOffset,engineFamilyFromBuild}=require("src/shared/native-offset-precision.ts");

/**
 * Shared mutable state, original API references, and constants.
 * All cross-module state is centralized here with controlled access via setters.
 */


// ── Build-time declarations ──────────────────────────────────────────

/* eslint-disable no-var */
// `process.env.EVENT_NAME` is replaced at build time by Vite's `define` config.
                                                                 
/* eslint-enable no-var */

// ── Constants ────────────────────────────────────────────────────────

/** Event name for settings updates (must match content script). */
const EVENT_NAME         = process.env.EVENT_NAME || "__x_evt";

/**
 * Event name for announcing an imminent worker-script fetch so the
 * background-script webRequest listener can allowlist the URL. One-way
 * (page-context → content script → background). Must match the
 * constant in `src/content/index.ts`.
 */
const ANNOUNCE_EVENT_NAME         = (process.env.EVENT_NAME || "__x_evt") + "_announce";

/**
 * Milliseconds to wait for settings before giving up.
 * This must be long enough to cover the background script round-trip on a
 * cold page load (GET_SETTINGS → background → content script → CustomEvent).
 * Falling through to the real API on timeout would leak the user's real
 * location to pages that call getCurrentPosition early (e.g. in <head>).
 */
const SETTINGS_WAIT_TIMEOUT = 3000;

/**
 * True when the local getters and `toString` / `toTimeString` / `toDateString`
 * overrides should derive local time by shifting the epoch by the Intl
 * `shortOffset` value (V8, JavaScriptCore), false when they should read
 * `formatToParts` (SpiderMonkey). Both give the same whole-second wall clock;
 * the split mirrors how each engine computes local time.
 *
 * This selects the component path only. It does NOT decide the precision of
 * `getTimezoneOffset`; that is {@link nativeFractionalOffset}, which Chrome 156
 * changed without changing this.
 *
 * `InternalError` is a SpiderMonkey-only global exposed to web content; V8 and
 * JavaScriptCore do not define it.
 */
function detectComponentsViaShortOffset()          {
  try {
    return typeof (globalThis                               ).InternalError === "undefined";
  } catch {
    return true;
  }
}

const componentsViaShortOffset          = detectComponentsViaShortOffset();

// ── Override registry ────────────────────────────────────────────────

const overrideRegistry = new Map                     ();

// ── Explicit timezone instances tracking ─────────────────────────────

const explicitTimezoneInstances = new WeakSet                     ();

// ── Original API references ──────────────────────────────────────────
// Captured at module load time, before any overrides are applied.

// eslint-disable-next-line @typescript-eslint/unbound-method
const originalFunctionToString = Function.prototype.toString;
// eslint-disable-next-line @typescript-eslint/unbound-method
const originalCall = Function.prototype.call;

const OriginalDate = Date;
const OriginalDateParse = Date.parse;

// Date prototype originals
// These are intentionally detached and always re-bound at call sites via `.call(this)`.
/* eslint-disable @typescript-eslint/unbound-method */
const originalGetTimezoneOffset = Date.prototype.getTimezoneOffset;
const OriginalDateTimeFormat = Intl.DateTimeFormat;
const originalResolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
const originalToString = Date.prototype.toString;
const originalToTimeString = Date.prototype.toTimeString;
const originalToLocaleString = Date.prototype.toLocaleString;
const originalToLocaleDateString = Date.prototype.toLocaleDateString;
const originalToDateString = Date.prototype.toDateString;
const originalToLocaleTimeString = Date.prototype.toLocaleTimeString;
const originalGetHours = Date.prototype.getHours;
const originalGetMinutes = Date.prototype.getMinutes;
const originalGetSeconds = Date.prototype.getSeconds;
const originalGetMilliseconds = Date.prototype.getMilliseconds;
const originalGetDate = Date.prototype.getDate;
const originalGetDay = Date.prototype.getDay;
const originalGetMonth = Date.prototype.getMonth;
const originalGetFullYear = Date.prototype.getFullYear;
const originalSetHours = Date.prototype.setHours;
const originalSetMinutes = Date.prototype.setMinutes;
const originalSetSeconds = Date.prototype.setSeconds;
const originalSetMilliseconds = Date.prototype.setMilliseconds;
const originalSetDate = Date.prototype.setDate;
const originalSetMonth = Date.prototype.setMonth;
const originalSetFullYear = Date.prototype.setFullYear;
const originalSetTime = Date.prototype.setTime;
/* eslint-enable @typescript-eslint/unbound-method */

/**
 * True when this engine's native `getTimezoneOffset` keeps the seconds of a
 * pre-standard-time offset (SpiderMonkey, V8 from Chrome 156), false when it
 * truncates them toward zero (V8 before Chrome 156, JavaScriptCore). The
 * `getTimezoneOffset` override follows it in every realm, and the worker
 * payload receives it as a literal, so no surface disagrees with the engine.
 *
 * Decided by a behavior probe of the natives captured above: native
 * `getTimezoneOffset` against the native local getters at 1800-01-01 12:00 UTC
 * in the real zone. When the real zone has no seconds there (UTC, Warsaw,
 * Taipei, ...), it falls back to the build's engine and, on Chromium, the
 * `Chrome/N` major in the user agent. See `@/shared/native-offset-precision`.
 *
 * Must stay below the Date originals (it reads them, and `const` is in the TDZ
 * until then). This module is evaluated before `index.ts` installs any
 * override, and the MAIN-world script runs at `document_start` before any page
 * script, so the probe sees native functions and no page can observe it. It
 * allocates one Date and leaves nothing behind.
 */
const nativeFractionalOffset          = decideNativeFractionalOffset(
  {
    Date: OriginalDate,
    getTimezoneOffset: originalGetTimezoneOffset,
    getFullYear: originalGetFullYear,
    getMonth: originalGetMonth,
    getDate: originalGetDate,
    getHours: originalGetHours,
    getMinutes: originalGetMinutes,
    getSeconds: originalGetSeconds,
    getMilliseconds: originalGetMilliseconds,
  },
  engineFamilyFromBuild(),
  () => navigator.userAgent
);

// Permissions original (may be undefined if API unavailable)
const originalPermissionsQuery = navigator.permissions?.query?.bind(navigator.permissions);

// Unbound native `Permissions.prototype.query`, captured before the override.
// Used to reproduce the browser's own brand-check error when `query` is called
// with a `this` that isn't a real `Permissions` object (native throws
// synchronously; our override must too). May be undefined if the Permissions
// API isn't exposed. See `permissions.ts`.
/* eslint-disable @typescript-eslint/unbound-method */
const nativePermissionsQuery =
  typeof Permissions !== "undefined" && Permissions.prototype
    ? Permissions.prototype.query
    : undefined;
/* eslint-enable @typescript-eslint/unbound-method */

/**
 * Original WebRTC constructor reference, captured at module load
 * time before any overrides. May be `undefined` on engines that
 * don't expose WebRTC at all (very rare — essentially legacy
 * mobile browsers). Consumed by `webrtc.ts` to build the pristine
 * passthrough when protection is disabled and to subclass the
 * brand-checked prototype when protection is enabled.
 */
const OriginalRTCPeerConnection                                       =
  typeof RTCPeerConnection !== "undefined" ? RTCPeerConnection : undefined;

// DOM method originals for iframe patching / DOM insertion wrapping
/* eslint-disable @typescript-eslint/unbound-method */
const originalAppendChild = Node.prototype.appendChild;
const originalInsertBefore = Node.prototype.insertBefore;
const originalReplaceChild = Node.prototype.replaceChild;
const originalAppend = Element.prototype.append;
const originalPrepend = Element.prototype.prepend;
const originalReplaceWith = Element.prototype.replaceWith;
const originalInsertAdjacentElement = Element.prototype.insertAdjacentElement;
const originalInsertAdjacentHTML = Element.prototype.insertAdjacentHTML;
/* eslint-enable @typescript-eslint/unbound-method */

// ── Mutable spoofing state ───────────────────────────────────────────

let debugEnabled = false;
let spoofingEnabled = false;
let spoofedLocation                         = null;
let timezoneData                      = null;
let settingsReceived = false;
/**
 * Content-script-level WebRTC IP-leak protection flag.
 *
 * Set from the settings CustomEvent and consumed by the
 * `installWebRTCOverride` module. When `true` the wrapped
 * `RTCPeerConnection` constructor refuses to gather any ICE
 * candidates (blocks srflx, host, relay — everything), and
 * `.getStats()` strips address/ip fields from local-candidate
 * reports. When `false` the native API passes through untouched.
 *
 * Orthogonal to `spoofingEnabled` — a user could have location
 * spoofing off but WebRTC protection on (closes the leak in
 * real-location mode too, useful for VPN users).
 */
let webrtcProtectionEnabled = false;

/**
 * Content-script-level "preserve permission prompts" flag.
 *
 * When false (default), the geolocation override answers `getCurrentPosition`
 * / `watchPosition` directly with spoofed coordinates and forces
 * `permissions.query` to report `"granted"` — so a site silently receives a
 * location and never sees the native browser prompt.
 *
 * When true, the override instead calls the real geolocation API to surface
 * the browser's own permission prompt; it substitutes spoofed coordinates only
 * after the user grants, and forwards denials/errors unchanged. The
 * `permissions.query` override also stops forcing `"granted"` and reports the
 * real permission state. This trades the seamless VPN-companion experience for
 * lower fingerprinting entropy (denied sites behave like a normal browser) and
 * genuine per-site user control. Set from the settings CustomEvent.
 */
let preserveGeolocationPrompt = false;

/**
 * The Reported Language to report to the page, or `null` to report the real one.
 *
 * Set from the settings CustomEvent (and from the Firefox document_start
 * bootstrap) and read by `locale-overrides.ts` plus the locale injection inside
 * the `Intl.DateTimeFormat` and `Date.prototype.toLocale*` overrides.
 *
 * Orthogonal to `timezoneData`: a user can spoof a timezone without a locale or
 * vice versa, and the two overrides must not interfere. Every consumer gates on
 * `spoofingEnabled && localeData`, so an out-of-scope tab (which receives
 * `enabled: false`) reports its real locale even though the value was delivered.
 *
 * Note there is no separate "enabled" flag for this: the background sends `null`
 * for every don't-spoof case, so a non-null value always means "spoof this".
 */
let localeData                    = null;

/**
 * The payload's `engineTimezone`: Engine-level Spoofing (Chromium) sets the
 * page's zone in the engine. Whether this realm's engine actually reports it is
 * decided per realm in `settings-listener.ts` (`timezoneData` is null where it
 * does). While true, the workers this realm starts re-check the real zone they
 * cache (`worker-patching.ts`). The page realm's own checks for an emulated
 * zone (`computeEpochAdjustment`, `lastModified`) don't read this: on Chromium
 * they always run, since Chrome can keep an override after the mode is off.
 * Always false on Firefox and Safari.
 */
let engineTimezoneMode = false;

/**
 * The page's zone where the engine owns Date/Intl in this realm (Engine-level
 * Spoofing, `timezoneData` null). Read only by `document-overrides.ts`: Chrome
 * formats `document.lastModified` in the OS zone, below the engine's emulated
 * one, so that getter still needs the zone. Null otherwise.
 */
let engineTimezoneData                      = null;

// Setter functions for state mutation from other modules
function setSpoofingEnabled(v         )       {
  spoofingEnabled = v;
}

function setSpoofedLocation(v                        )       {
  spoofedLocation = v;
}

function setTimezoneData(v                     )       {
  timezoneData = v;
}

function setSettingsReceived(v         )       {
  settingsReceived = v;
}

function setDebugEnabled(v         )       {
  debugEnabled = v;
}

function setWebRTCProtectionEnabled(v         )       {
  webrtcProtectionEnabled = v;
}

function setPreserveGeolocationPrompt(v         )       {
  preserveGeolocationPrompt = v;
}

function setLocaleData(v                   )       {
  localeData = v;
}

function setEngineTimezoneMode(v         )       {
  engineTimezoneMode = v;
}

function setEngineTimezoneData(v                     )       {
  engineTimezoneData = v;
}


Object.defineProperty(exports,"EVENT_NAME",{enumerable:true,get:()=>EVENT_NAME});
Object.defineProperty(exports,"ANNOUNCE_EVENT_NAME",{enumerable:true,get:()=>ANNOUNCE_EVENT_NAME});
Object.defineProperty(exports,"SETTINGS_WAIT_TIMEOUT",{enumerable:true,get:()=>SETTINGS_WAIT_TIMEOUT});
Object.defineProperty(exports,"componentsViaShortOffset",{enumerable:true,get:()=>componentsViaShortOffset});
Object.defineProperty(exports,"overrideRegistry",{enumerable:true,get:()=>overrideRegistry});
Object.defineProperty(exports,"explicitTimezoneInstances",{enumerable:true,get:()=>explicitTimezoneInstances});
Object.defineProperty(exports,"originalFunctionToString",{enumerable:true,get:()=>originalFunctionToString});
Object.defineProperty(exports,"originalCall",{enumerable:true,get:()=>originalCall});
Object.defineProperty(exports,"OriginalDate",{enumerable:true,get:()=>OriginalDate});
Object.defineProperty(exports,"OriginalDateParse",{enumerable:true,get:()=>OriginalDateParse});
Object.defineProperty(exports,"originalGetTimezoneOffset",{enumerable:true,get:()=>originalGetTimezoneOffset});
Object.defineProperty(exports,"OriginalDateTimeFormat",{enumerable:true,get:()=>OriginalDateTimeFormat});
Object.defineProperty(exports,"originalResolvedOptions",{enumerable:true,get:()=>originalResolvedOptions});
Object.defineProperty(exports,"originalToString",{enumerable:true,get:()=>originalToString});
Object.defineProperty(exports,"originalToTimeString",{enumerable:true,get:()=>originalToTimeString});
Object.defineProperty(exports,"originalToLocaleString",{enumerable:true,get:()=>originalToLocaleString});
Object.defineProperty(exports,"originalToLocaleDateString",{enumerable:true,get:()=>originalToLocaleDateString});
Object.defineProperty(exports,"originalToDateString",{enumerable:true,get:()=>originalToDateString});
Object.defineProperty(exports,"originalToLocaleTimeString",{enumerable:true,get:()=>originalToLocaleTimeString});
Object.defineProperty(exports,"originalGetHours",{enumerable:true,get:()=>originalGetHours});
Object.defineProperty(exports,"originalGetMinutes",{enumerable:true,get:()=>originalGetMinutes});
Object.defineProperty(exports,"originalGetSeconds",{enumerable:true,get:()=>originalGetSeconds});
Object.defineProperty(exports,"originalGetMilliseconds",{enumerable:true,get:()=>originalGetMilliseconds});
Object.defineProperty(exports,"originalGetDate",{enumerable:true,get:()=>originalGetDate});
Object.defineProperty(exports,"originalGetDay",{enumerable:true,get:()=>originalGetDay});
Object.defineProperty(exports,"originalGetMonth",{enumerable:true,get:()=>originalGetMonth});
Object.defineProperty(exports,"originalGetFullYear",{enumerable:true,get:()=>originalGetFullYear});
Object.defineProperty(exports,"originalSetHours",{enumerable:true,get:()=>originalSetHours});
Object.defineProperty(exports,"originalSetMinutes",{enumerable:true,get:()=>originalSetMinutes});
Object.defineProperty(exports,"originalSetSeconds",{enumerable:true,get:()=>originalSetSeconds});
Object.defineProperty(exports,"originalSetMilliseconds",{enumerable:true,get:()=>originalSetMilliseconds});
Object.defineProperty(exports,"originalSetDate",{enumerable:true,get:()=>originalSetDate});
Object.defineProperty(exports,"originalSetMonth",{enumerable:true,get:()=>originalSetMonth});
Object.defineProperty(exports,"originalSetFullYear",{enumerable:true,get:()=>originalSetFullYear});
Object.defineProperty(exports,"originalSetTime",{enumerable:true,get:()=>originalSetTime});
Object.defineProperty(exports,"nativeFractionalOffset",{enumerable:true,get:()=>nativeFractionalOffset});
Object.defineProperty(exports,"originalPermissionsQuery",{enumerable:true,get:()=>originalPermissionsQuery});
Object.defineProperty(exports,"nativePermissionsQuery",{enumerable:true,get:()=>nativePermissionsQuery});
Object.defineProperty(exports,"OriginalRTCPeerConnection",{enumerable:true,get:()=>OriginalRTCPeerConnection});
Object.defineProperty(exports,"originalAppendChild",{enumerable:true,get:()=>originalAppendChild});
Object.defineProperty(exports,"originalInsertBefore",{enumerable:true,get:()=>originalInsertBefore});
Object.defineProperty(exports,"originalReplaceChild",{enumerable:true,get:()=>originalReplaceChild});
Object.defineProperty(exports,"originalAppend",{enumerable:true,get:()=>originalAppend});
Object.defineProperty(exports,"originalPrepend",{enumerable:true,get:()=>originalPrepend});
Object.defineProperty(exports,"originalReplaceWith",{enumerable:true,get:()=>originalReplaceWith});
Object.defineProperty(exports,"originalInsertAdjacentElement",{enumerable:true,get:()=>originalInsertAdjacentElement});
Object.defineProperty(exports,"originalInsertAdjacentHTML",{enumerable:true,get:()=>originalInsertAdjacentHTML});
Object.defineProperty(exports,"debugEnabled",{enumerable:true,get:()=>debugEnabled});
Object.defineProperty(exports,"spoofingEnabled",{enumerable:true,get:()=>spoofingEnabled});
Object.defineProperty(exports,"spoofedLocation",{enumerable:true,get:()=>spoofedLocation});
Object.defineProperty(exports,"timezoneData",{enumerable:true,get:()=>timezoneData});
Object.defineProperty(exports,"settingsReceived",{enumerable:true,get:()=>settingsReceived});
Object.defineProperty(exports,"webrtcProtectionEnabled",{enumerable:true,get:()=>webrtcProtectionEnabled});
Object.defineProperty(exports,"preserveGeolocationPrompt",{enumerable:true,get:()=>preserveGeolocationPrompt});
Object.defineProperty(exports,"localeData",{enumerable:true,get:()=>localeData});
Object.defineProperty(exports,"engineTimezoneMode",{enumerable:true,get:()=>engineTimezoneMode});
Object.defineProperty(exports,"engineTimezoneData",{enumerable:true,get:()=>engineTimezoneData});
Object.defineProperty(exports,"setSpoofingEnabled",{enumerable:true,get:()=>setSpoofingEnabled});
Object.defineProperty(exports,"setSpoofedLocation",{enumerable:true,get:()=>setSpoofedLocation});
Object.defineProperty(exports,"setTimezoneData",{enumerable:true,get:()=>setTimezoneData});
Object.defineProperty(exports,"setSettingsReceived",{enumerable:true,get:()=>setSettingsReceived});
Object.defineProperty(exports,"setDebugEnabled",{enumerable:true,get:()=>setDebugEnabled});
Object.defineProperty(exports,"setWebRTCProtectionEnabled",{enumerable:true,get:()=>setWebRTCProtectionEnabled});
Object.defineProperty(exports,"setPreserveGeolocationPrompt",{enumerable:true,get:()=>setPreserveGeolocationPrompt});
Object.defineProperty(exports,"setLocaleData",{enumerable:true,get:()=>setLocaleData});
Object.defineProperty(exports,"setEngineTimezoneMode",{enumerable:true,get:()=>setEngineTimezoneMode});
Object.defineProperty(exports,"setEngineTimezoneData",{enumerable:true,get:()=>setEngineTimezoneData});
},
"src/content/injected/timezone-helpers.ts":function(exports,require){
"use strict";
const {OriginalDate,OriginalDateTimeFormat,originalGetTimezoneOffset,originalResolvedOptions}=require("src/content/injected/state.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Pure/near-pure timezone utility functions.
 * No side effects on global objects — uses OriginalDateTimeFormat from state
 * to avoid self-interference with the spoofed DateTimeFormat constructor.
 */



const logger = createLogger("INJ");

/**
 * Resolve the REAL system IANA timezone id via the native (pre-override)
 * Intl.DateTimeFormat, cached for the lifetime of the realm. Used to compute the
 * real system offset at full sub-minute precision (see computeEpochAdjustment),
 * independent of the spoofed timezone. Falls back to "UTC" if resolution fails.
 *
 * "Real" means the zone the engine itself uses for local time. On Chromium a
 * CDP override can change that under the realm (one that lands, changes or is
 * kept after this was cached), so `computeEpochAdjustment` re-checks it there.
 */
let _realTimeZoneId                    ;
function getRealTimeZoneId()         {
  if (_realTimeZoneId !== undefined) return _realTimeZoneId;
  try {
    _realTimeZoneId = originalResolvedOptions.call(new OriginalDateTimeFormat()).timeZone;
  } catch {
    _realTimeZoneId = "UTC";
  }
  return _realTimeZoneId;
}

/**
 * Whether this realm's engine already reports `id` as its own zone: the native
 * default `DateTimeFormat` resolves to the same zone as one built for `id`.
 * Both sides go through the engine's own canonicalization, so an alias
 * (`Asia/Calcutta` / `Asia/Kolkata`) compares equal. In Engine-level Spoofing a
 * realm where this holds keeps native Date/Intl; one where it doesn't (a
 * cross-site iframe in its own process, an override that hasn't landed)
 * installs the injected overrides. False on any error.
 */
function engineReportsZone(id        )          {
  try {
    const own = originalResolvedOptions.call(new OriginalDateTimeFormat()).timeZone;
    const wanted = originalResolvedOptions.call(
      new OriginalDateTimeFormat("en-US", { timeZone: id })
    ).timeZone;
    return own === wanted;
  } catch {
    return false;
  }
}

/** Validate that an unknown value conforms to the TimezoneData interface. */
function validateTimezoneData(tz         )                     {
  if (!tz || typeof tz !== "object") {
    return false;
  }

  const t = tz                         ;

  if (typeof t.identifier !== "string" || t.identifier.length === 0) {
    logger.error("Invalid timezone identifier:", t.identifier);
    return false;
  }

  if (typeof t.offset !== "number" || !Number.isFinite(t.offset)) {
    logger.error("Invalid timezone offset:", t.offset);
    return false;
  }

  if (typeof t.dstOffset !== "number" || !Number.isFinite(t.dstOffset)) {
    logger.error("Invalid timezone dstOffset:", t.dstOffset);
    return false;
  }

  return true;
}

/** Resolved date/time components from native `formatToParts` for a spoofed timezone. */
                                    
                                               
                                         
                                     
                                                            
                       
                         
                         
 

/** Map short weekday names from formatToParts to numeric 0-6 (0=Sunday). */
const WEEKDAY_TO_NUMBER                         = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

// ── Single-entry cache for resolvePartsForDate ───────────────────────
let _partsCacheEpoch = NaN;
let _partsCacheTz = "";
let _partsCacheValue                               ;

/**
 * Resolve date/time components via native `formatToParts` for the given
 * date and IANA timezone. Returns `undefined` for invalid dates (NaN epoch)
 * so callers can fall back to original methods.
 *
 * Uses a single-entry cache keyed by (epoch-ms, timezone-id) — optimal for
 * the dominant pattern of multiple getters called on the same Date instance.
 */
function resolvePartsForDate(date      , timezoneId        )                                {
  const epoch = date.getTime();
  if (isNaN(epoch)) return undefined;

  if (epoch === _partsCacheEpoch && timezoneId === _partsCacheTz) {
    logger.trace("resolvePartsForDate: cache hit", timezoneId);
    return _partsCacheValue;
  }

  const fmt = new OriginalDateTimeFormat("en-US", {
    timeZone: timezoneId,
    weekday: "short",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: false,
  });

  const parts = fmt.formatToParts(date);

  let year = 0,
    month = 0,
    day = 0,
    hour = 0,
    minute = 0,
    second = 0;
  let weekday = "";

  for (const p of parts) {
    switch (p.type) {
      case "year":
        year = parseInt(p.value, 10);
        break;
      case "month":
        month = parseInt(p.value, 10);
        break;
      case "day":
        day = parseInt(p.value, 10);
        break;
      case "weekday":
        weekday = p.value;
        break;
      case "hour":
        hour = parseInt(p.value, 10);
        break;
      case "minute":
        minute = parseInt(p.value, 10);
        break;
      case "second":
        second = parseInt(p.value, 10);
        break;
    }
  }

  // hour12:false with en-US can produce "24" for midnight — normalize to 0
  if (hour === 24) hour = 0;

  const result                    = { year, month, day, weekday, hour, minute, second };

  logger.trace("resolvePartsForDate:", epoch, timezoneId, year, month, day, hour, minute, second);

  _partsCacheEpoch = epoch;
  _partsCacheTz = timezoneId;
  _partsCacheValue = result;

  return result;
}
/**
 * Derive the UTC offset (in minutes, positive = east of UTC) for a given date
 * and IANA timezone using the same `formatToParts` path that the component
 * getters use. This ensures `getTimezoneOffset` and `getHours`/`getDate`/etc.
 * are always derived from the exact same native resolution, producing
 * consistent fingerprints on both Chrome and Firefox.
 *
 * Algorithm (same as TZP's "components" offset):
 *   1. Get local wall-clock components via `formatToParts` in the spoofed tz
 *   2. Construct a UTC date from those components
 *   3. offset = (localAsUTC - originalEpoch) / 60000
 *
 * Returns `undefined` for invalid dates (NaN epoch).
 */
function deriveOffsetFromParts(date      , timezoneId        )                     {
  const epoch = date.getTime();
  if (isNaN(epoch)) return undefined;

  const parts = resolvePartsForDate(date, timezoneId);
  if (!parts) return undefined;

  // Construct a UTC date from the local wall-clock components.
  // Date.UTC expects 0-indexed month.
  const localAsUTC = OriginalDate.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );

  // Strip sub-second precision from the epoch since formatToParts only
  // resolves to whole seconds. Without this, milliseconds in the original
  // epoch would produce fractional-minute offsets for modern timezones
  // that should have clean whole-minute offsets.
  const epochSeconds = Math.floor(epoch / 1000) * 1000;

  // The difference between the local-as-UTC epoch and the real UTC epoch
  // gives us the offset in milliseconds. Convert to minutes.
  const offsetMinutes = (localAsUTC - epochSeconds) / 60000;
  logger.trace(
    "deriveOffsetFromParts:",
    parts.year,
    parts.month,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    localAsUTC,
    epochSeconds,
    offsetMinutes
  );
  return offsetMinutes;
}

/** Parse a GMT offset string like "GMT+5:30" or "GMT-8" into fractional minutes from UTC.
 *  Returns exact fractional minutes for sub-minute offsets (e.g. "GMT+9:18:59" → 558.9833...).
 *  This matches native getTimezoneOffset() behavior which returns fractional values for
 *  historical sub-minute LMT offsets. */
function parseGMTOffset(gmtString        )         {
  if (gmtString === "GMT" || gmtString === "UTC") {
    return 0;
  }

  // Handle GMT±H:MM:SS (historical sub-minute offsets like GMT+0:53:28)
  // as well as the standard GMT±H:MM and GMT±H formats.
  const match = gmtString.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?$/);
  if (!match) {
    return 0;
  }

  const sign = match[1] === "+" ? 1 : -1;
  const hours = parseInt(match[2], 10);
  const minutes = parseInt(match[3] || "0", 10);
  const seconds = parseInt(match[4] || "0", 10);
  // Return exact fractional minutes to match native getTimezoneOffset() behavior.
  // Native engines return fractional values like -558.9833... for +9:18:59.
  return sign * (hours * 60 + minutes + seconds / 60);
}

/**
 * Resolve the actual UTC offset for a given date and IANA timezone using
 * Intl.DateTimeFormat. Returns offset in minutes from UTC (positive = east).
 * Falls back to the stored timezone.offset on any error.
 *
 * Results are cached per (epoch, timezoneId) to guarantee that repeated calls
 * for the same date always return the same offset. This is critical on Chrome
 * where the Intl engine can return non-deterministic shortOffset strings for
 * historical sub-minute LMT offsets (e.g., GMT+9:18:59 on one call vs
 * GMT+9:18:57 on the next for the same UTC instant in Asia/Tokyo 1879).
 */
let _offsetCacheEpoch = NaN;
let _offsetCacheTz = "";
let _offsetCacheValue = 0;

function getIntlBasedOffset(date      , timezoneId        , fallbackOffset        )         {
  const epoch = date.getTime();
  if (epoch === _offsetCacheEpoch && timezoneId === _offsetCacheTz) {
    logger.trace("getIntlBasedOffset: cache hit", _offsetCacheValue);
    return _offsetCacheValue;
  }
  try {
    const formatter = new OriginalDateTimeFormat("en-US", {
      timeZone: timezoneId,
      timeZoneName: "shortOffset",
    });
    const parts = formatter.formatToParts(date);
    const tzPart = parts.find((p) => p.type === "timeZoneName");
    const result = parseGMTOffset(tzPart?.value ?? "GMT");
    logger.trace("getIntlBasedOffset:", epoch, timezoneId, tzPart?.value ?? "GMT", result);
    _offsetCacheEpoch = epoch;
    _offsetCacheTz = timezoneId;
    _offsetCacheValue = result;
    return result;
  } catch {
    // Invalid IANA identifier or unsupported environment — use fallback
    logger.warn("getIntlBasedOffset: fallback", timezoneId, fallbackOffset);
    return fallbackOffset;
  }
}

/**
 * Compute the local time in the spoofed timezone by shifting the UTC epoch
 * by the Intl-based offset. Returns a Date whose UTC methods give the
 * wall-clock time in the spoofed timezone.
 *
 * This is the same offset used by getTimezoneOffset, guaranteeing consistency
 * across all Date API overrides.
 */
function getLocalDateViaOffset(
  date      ,
  timezoneId        ,
  fallbackOffset        
)       {
  const offsetMinutes = getIntlBasedOffset(date, timezoneId, fallbackOffset);
  return new OriginalDate(date.getTime() + offsetMinutes * 60000);
}

/** Convert an offset in minutes east of UTC to a `GMT±HHMM` string.
 *  Prints whole minutes truncated toward zero, with the sign of the truncated
 *  value, as every engine's native toString() does (V8 date.cc, SpiderMonkey
 *  jsdate.cpp, JavaScriptCore DateConversion.cpp): 1879 Tokyo, +9:18:59, prints
 *  GMT+0918, even on engines whose getTimezoneOffset keeps the seconds. */
function formatGMTOffset(offsetMinutes        )         {
  const whole = Math.trunc(offsetMinutes);
  const sign = whole < 0 ? "-" : "+";
  const abs = Math.abs(whole);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `GMT${sign}${String(hours).padStart(2, "0")}${String(minutes).padStart(2, "0")}`;
}

/** Extract the long timezone name (e.g. "Pacific Daylight Time") for a date and IANA tz. */
function getLongTimezoneName(date      , timezoneId        )         {
  try {
    const formatter = new OriginalDateTimeFormat(undefined, {
      timeZone: timezoneId,
      timeZoneName: "long",
    });
    const parts = formatter.formatToParts(date);
    const tzPart = parts.find((p) => p.type === "timeZoneName");
    if (tzPart && /^GMT[+-]/.test(tzPart.value)) {
      // V8 DateCache::LocalTimezone 对超出 OS 范围的日期映射 EquivalentYear。
      // 偏移仍使用历史 tzdb；仅显示名称沿用该映射年份的夏令时状态。
      const year = date.getUTCFullYear();
      const jan = new OriginalDate(0); jan.setUTCFullYear(year,0,1);
      const leap = year%4===0 && (year%100!==0 || year%400===0);
      const recent = (leap?1956:1967)+(jan.getUTCDay()*12)%28;
      const equivalent = 2008+(recent+84-2008)%28;
      const representative = new OriginalDate(date.getTime());representative.setUTCFullYear(equivalent);
      return formatter.formatToParts(representative).find(p=>p.type === "timeZoneName")?.value ?? tzPart.value;
    }
    return tzPart?.value ?? timezoneId;
  } catch {
    return timezoneId;
  }
}

// ── Date constructor helpers ─────────────────────────────────────────

/**
 * Determine if a date string lacks an explicit timezone indicator.
 * Returns true if the string is "ambiguous" (no tz info), meaning
 * the JS engine will parse it using the local timezone.
 *
 * Explicit indicators: Z, UTC, GMT, ±HH:MM, ±HHMM, ±HH (at end)
 * ISO 8601 date-only (e.g. "2024-01-15") is treated as explicit (UTC per spec).
 */
function isAmbiguousDateString(str        )          {
  // ISO 8601 date-only: YYYY-MM-DD with no time component → UTC per ECMAScript spec
  if (/^\d{4}-\d{2}-\d{2}$/.test(str.trim())) {
    return false;
  }

  // Check for explicit timezone indicators
  const hasExplicitTz =
    // Trailing Z (UTC designator) — e.g. "2024-01-15T12:00:00Z"
    /Z$/i.test(str.trim()) ||
    // UTC or GMT keywords (case-insensitive)
    /\b(?:UTC|GMT)\b/i.test(str) ||
    // ±HH:MM, ±HHMM, or ±HH at end of string
    /[+-]\d{2}(?::?\d{2})?$/.test(str.trim());

  return !hasExplicitTz;
}

/**
 * Compute the epoch adjustment in milliseconds to shift a timestamp
 * from real-local-time interpretation to spoofed-local-time interpretation.
 *
 * The algorithm resolves the spoofed offset at the correct UTC instant
 * (the wall-clock time interpreted in the spoofed timezone) and then
 * verifies the offset at the *final* adjusted epoch, iterating until
 * stable. This guarantees that `getUTC*` component differences on the
 * adjusted date exactly match what `getTimezoneOffset` reports, even
 * for historical dates with sub-minute LMT offsets where Chrome's Intl
 * engine may return slightly different shortOffset strings for nearby
 * UTC instants.
 *
 * @param parsedDate - Date object parsed in real local time
 * @param timezoneId - Spoofed IANA timezone identifier
 * @param fallbackOffset - Fallback offset from timezoneData (minutes, positive = east)
 * @returns adjustment in milliseconds (add to epoch)
 */
function computeEpochAdjustment(
  parsedDate      ,
  timezoneId        ,
  fallbackOffset        
)         {
  // (a) Real system offset in minutes (positive = west of UTC, getTimezoneOffset
  //     convention), resolved at FULL sub-minute precision.
  //
  //     We cannot use getTimezoneOffset() here: V8 before Chrome 156 and
  //     JavaScriptCore truncate sub-minute historical LMT offsets to a whole
  //     minute in it, while the native Date constructor (which produced
  //     parsedDate.getTime()) uses the full-precision offset. Mixing the two
  //     leaks the dropped fraction into the adjustment —
  //     e.g. spoofing America/Sao_Paulo (LMT -3:06:28) from a machine also in
  //     Sao_Paulo produced 186.9333 instead of the native 186.4667. Resolving the
  //     real offset via Intl (same shortOffset path as the spoofed offset) keeps
  //     both sides at the same precision so the fraction cancels correctly.
  const realEastFallback = -originalGetTimezoneOffset.call(parsedDate);
  let realOffset = -getIntlBasedOffset(parsedDate, getRealTimeZoneId(), realEastFallback);
  // On Chromium the engine's zone can change after the realm cached it (a CDP
  // override that lands after this realm installed the injected overrides, or
  // one Chrome keeps after Engine-level Spoofing is turned off), whatever the
  // payload says now. Native getTimezoneOffset always follows the engine, and
  // it differs from the cached zone's offset by under a minute only through
  // truncation, so a gap of a minute or more means the cache is stale.
  // (`realOffset` is positive-west, `realEastFallback` positive-east.)
  if (__CHROMIUM__ && Math.abs(realOffset + realEastFallback) >= 1) {
    _realTimeZoneId = undefined;
    realOffset = -getIntlBasedOffset(parsedDate, getRealTimeZoneId(), realEastFallback);
  }

  // (b) Compute the wall-clock time as a UTC epoch.
  //     parsedDate.getTime() is the UTC instant the browser chose when parsing
  //     the ambiguous string in the real local timezone. Adding realOffset * 60000
  //     "undoes" the real timezone interpretation, giving us the raw wall-clock epoch.
  const utcEpoch = parsedDate.getTime() + realOffset * 60000;

  try {
    // (c) Create a probe date at the estimated UTC instant for the spoofed timezone.
    //     fallbackOffset is positive-east (Intl convention), so subtract it to go from
    //     wall-clock to UTC in the spoofed timezone.
    const probeDate = new OriginalDate(utcEpoch - fallbackOffset * 60000);

    logger.trace(
      "computeEpochAdjustment: inputs",
      realOffset,
      utcEpoch,
      probeDate.getTime(),
      fallbackOffset
    );

    // (d) Resolve the actual spoofed offset at the probe instant (positive = east).
    let spoofedOffset = getIntlBasedOffset(probeDate, timezoneId, fallbackOffset);

    // (e) Refine for DST boundary crossings: if the resolved offset differs
    //     from our initial estimate, the probe was at the wrong instant. Re-probe
    //     with the corrected offset.
    if (spoofedOffset !== fallbackOffset) {
      const refinedProbe = new OriginalDate(utcEpoch - spoofedOffset * 60000);
      const originalOffset = spoofedOffset;
      spoofedOffset = getIntlBasedOffset(refinedProbe, timezoneId, fallbackOffset);
      logger.debug("computeEpochAdjustment: DST refinement", originalOffset, spoofedOffset);
    }

    // (f) Every engine's native Date constructor interprets ambiguous local-time
    //     inputs using the FULL sub-minute offset (only getTimezoneOffset() may
    //     truncate, on a separate code path). Keeping full precision here makes
    //     the epoch — and therefore getTime/valueOf/Date.parse/component arithmetic —
    //     match what a real browser in the spoofed zone reports (e.g. Asia/Tokyo 1879
    //     resolves to -558.9833, not -558 or -560). getTimezoneOffset's per-engine
    //     truncation is applied only in its own override, not here.
    return Math.round((-spoofedOffset - realOffset) * 60000);
  } catch {
    // Fall back to a simple adjustment using the fallback offset on any error.
    const adjustment = Math.round((-fallbackOffset - realOffset) * 60000);
    logger.warn("computeEpochAdjustment: fallback", fallbackOffset, adjustment);
    return adjustment;
  }
}


Object.defineProperty(exports,"engineReportsZone",{enumerable:true,get:()=>engineReportsZone});
Object.defineProperty(exports,"validateTimezoneData",{enumerable:true,get:()=>validateTimezoneData});
Object.defineProperty(exports,"WEEKDAY_TO_NUMBER",{enumerable:true,get:()=>WEEKDAY_TO_NUMBER});
Object.defineProperty(exports,"resolvePartsForDate",{enumerable:true,get:()=>resolvePartsForDate});
Object.defineProperty(exports,"deriveOffsetFromParts",{enumerable:true,get:()=>deriveOffsetFromParts});
Object.defineProperty(exports,"parseGMTOffset",{enumerable:true,get:()=>parseGMTOffset});
Object.defineProperty(exports,"getIntlBasedOffset",{enumerable:true,get:()=>getIntlBasedOffset});
Object.defineProperty(exports,"getLocalDateViaOffset",{enumerable:true,get:()=>getLocalDateViaOffset});
Object.defineProperty(exports,"formatGMTOffset",{enumerable:true,get:()=>formatGMTOffset});
Object.defineProperty(exports,"getLongTimezoneName",{enumerable:true,get:()=>getLongTimezoneName});
Object.defineProperty(exports,"isAmbiguousDateString",{enumerable:true,get:()=>isAmbiguousDateString});
Object.defineProperty(exports,"computeEpochAdjustment",{enumerable:true,get:()=>computeEpochAdjustment});
},
"src/content/injected/function-masking.ts":function(exports,require){
"use strict";
const {overrideRegistry,originalFunctionToString,originalCall}=require("src/content/injected/state.ts");

/**
 * Function masking infrastructure for anti-fingerprinting.
 *
 * Provides the override registry, toString masking, and utilities to make
 * overridden JS functions indistinguishable from native functions.
 *
 * Must be initialized (via `initFunctionMasking()`) before any other
 * override module registers functions.
 */


/**
 * This injected script's own URL, captured once at module load from a throwaway
 * stack. In a `world: "MAIN"` content script this is the
 * `chrome-extension://<id>/…` (or `moz-extension://…` / `safari-web-extension://…`)
 * resource URL. Used by `stripExtensionFramesFromStack` to remove our own frames
 * from thrown-error stacks so a page can't read the extension id off an error a
 * fingerprinter provokes. `null` when it can't be determined (scrubbing then
 * no-ops). Restricted to extension schemes so we never strip a page's own frames.
 */
const SELF_SCRIPT_URL                = (() => {
  try {
    const stack = new Error().stack;
    if (typeof stack !== "string") return null;
    const match = stack.match(
      /((?:chrome-extension|moz-extension|safari-web-extension):\/\/[^\s):]+)/
    );
    return match ? match[1] : null;
  } catch {
    return null;
  }
})();

/**
 * Remove any stack frames that reference this injected script from a thrown
 * error, in place. After scrubbing, an error the browser threw from inside one
 * of our overrides looks like the native throw a page would see with no
 * extension present (message + the page's own frames). No-op when the self URL
 * is unknown or the stack isn't a writable string. Blink-relevant: Firefox and
 * Safari already anonymize content-script frames, but scrubbing is harmless there.
 */
function stripExtensionFramesFromStack(err         )       {
  // Duck-type instead of `instanceof Error`: an error thrown in an iframe realm
  // is an instance of THAT realm's Error, so a top-realm `instanceof Error`
  // check is false for it and would skip scrubbing — leaking the extension id
  // through the iframe cascade. Any object with a writable string `stack`
  // qualifies, which is exactly what we need cross-realm.
  if (!SELF_SCRIPT_URL || err === null || typeof err !== "object") return;
  const e = err                       ;
  if (typeof e.stack !== "string") return;
  const cleaned = e.stack
    .split("\n")
    .filter((line) => !line.includes(SELF_SCRIPT_URL))
    .join("\n");
  try {
    e.stack = cleaned;
  } catch {
    // `stack` is non-configurable on some engines — leave it as-is.
  }
}

/**
 * This injected script's own resource URL (`chrome-extension://<id>/…`), or
 * `null` when it couldn't be determined. Exposed for the error-report
 * sanitizer, which needs to recognize our-origin uncaught errors to scrub the
 * `ErrorEvent.filename` / `window.onerror` `source` channel (which
 * `stripExtensionFramesFromStack` — a `.stack`-only scrub — can't reach).
 */
function getSelfScriptUrl()                {
  return SELF_SCRIPT_URL;
}

/** Register a function in the override registry for toString masking. */
function registerOverride(fn             , nativeName        )       {
  overrideRegistry.set(fn, nativeName);
}

/**
 * Whether this engine's native accessor `toString()` carries the same `get `/`set `
 * prefix that its `.name` carries. Engines disagree, and the difference is visible:
 *
 *   - **V8**: `.name` is `"get size"` and `toString()` is
 *     `"function get size() { [native code] }"` — prefixed in both.
 *   - **SpiderMonkey**: `.name` is `"get size"` but `toString()` is
 *     `"function size() {\n    [native code]\n}"` — prefixed in `name` ONLY.
 *
 * Masking every accessor as `function get <prop>()` therefore matched V8 and stood
 * out on Firefox, where every genuine accessor omits the prefix. Confirmed against
 * live controls: `Navigator.prototype.userAgent`, `vendor` and
 * `hardwareConcurrency` all report `function <prop>()` on Firefox, while our
 * overridden `language` reported `function get language()`.
 *
 * Derived at runtime from `Map.prototype.size` — a native accessor we never
 * override, present on every engine we support — rather than branched on a
 * build-time engine flag, so a future engine or a change in either engine's
 * formatting is picked up automatically. Same approach as the `[native code]`
 * surround derivation in {@link initFunctionMasking}.
 */
const nativeAccessorToStringIsPrefixed          = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: the detached getter is only ever passed to toString, never invoked
    const nativeGet = Object.getOwnPropertyDescriptor(Map.prototype, "size")?.get;
    if (typeof nativeGet !== "function") return true; // assume V8 shape
    // Must use the captured original: our own toString patch may already be live.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
    const src          = (originalCall       ).call(originalFunctionToString, nativeGet);
    return typeof src === "string" && src.includes("get size");
  } catch {
    return true;
  }
})();

/**
 * The name an accessor override should be MASKED as, for `toString()` purposes.
 *
 * Not the same as its `.name`, which keeps the `get `/`set ` prefix on every
 * engine — see {@link nativeAccessorToStringIsPrefixed}.
 */
function accessorMaskName(kind               , prop        )         {
  return nativeAccessorToStringIsPrefixed ? `${kind} ${prop}` : prop;
}

/**
 * Make a JS function indistinguishable from a native function by:
 * - Setting name/length to match the original
 * - Deleting the prototype property (native functions don't have one)
 * - Ensuring ownKeys returns only ["length", "name"]
 */
function disguiseAsNative(
  fn             ,
  nativeName        ,
  expectedLength        
)       {
  // `length` BEFORE `name`: native functions enumerate as ["length","name"] on
  // both V8 and SpiderMonkey, and SpiderMonkey reifies these lazily — so the
  // order we define them in becomes the order `Reflect.ownKeys` reports. Defining
  // `name` first produced ["name","length"], which differs from every native and
  // is trivially enumerable. V8 is unaffected (both are already own properties by
  // then, and redefining preserves position), so this is correct on both.
  Object.defineProperty(fn, "length", {
    value: expectedLength,
    configurable: true,
    enumerable: false,
    writable: false,
  });
  // Set name to match the native function
  Object.defineProperty(fn, "name", {
    value: nativeName,
    configurable: true,
    enumerable: false,
    writable: false,
  });
  // Native non-constructor functions don't have a prototype property.
  // Arrow functions already lack prototype (no-op). Function expressions
  // need it deleted. Do NOT call this on DateOverride — Date is a constructor.
  // Guard: only delete if the property is configurable. In strict mode,
  // deleting a non-configurable property throws TypeError.
  if ("prototype" in fn) {
    const desc = Object.getOwnPropertyDescriptor(fn, "prototype");
    if (desc?.configurable) {
      delete (fn                           ).prototype;
    }
  }
}

/**
 * Wrap a function expression in a method-shorthand wrapper so that
 * the result has no `prototype` property and no `[[Construct]]` internal
 * slot, matching native method behaviour. Unlike Proxy, method shorthand
 * is not detectable by Firefox's "incompatible Proxy" error checks.
 *
 * The wrapper preserves `this` binding from the caller.
 */
/**
 * Whether `fn` has an internal `[[Construct]]` method — i.e. whether `new fn()`
 * is legal — determined WITHOUT running it.
 *
 * A Proxy is given a `[[Construct]]` slot only when its target has one, and a
 * `construct` trap intercepts the call before the target's body ever executes. So
 * wrapping and constructing the proxy is a pure query: no side effects, no real
 * instance allocated, safe to run against arbitrary natives at document_start.
 *
 * The obvious alternatives don't work. `"prototype" in fn` is false for arrow
 * functions but true for plenty of non-constructors, `typeof` can't see the
 * distinction at all, and `fn.toString()` is unreliable on natives (and on
 * anything we've already masked). The internal slot is not otherwise reflectable,
 * so the Proxy probe is the only accurate check.
 */
function isConstructible(fn         )          {
  if (typeof fn !== "function") return false;
  try {
    Reflect.construct(
      new Proxy(fn               , { construct: () => ({}) })                               ,
      []
    );
    return true;
  } catch {
    return false;
  }
}

function stripConstruct(fn             )              {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: method shorthand destructuring for anti-fingerprint (no prototype/[[Construct]])
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    method(         ) {
      // Use Reflect.apply instead of fn.apply — Chrome's stack trace
      // leaks "Object.apply" which fails the arkenfox validScope check.
      // Reflect.apply doesn't appear as "Object.apply" in the stack.
      try {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, prefer-rest-params
        const result = Reflect.apply(fn, this, Array.prototype.slice.call(arguments)             );
        // Async twin of the catch below: a Promise-returning WebIDL op
        // (permissions.query, RTCPeerConnection.getStats, serviceWorker.register)
        // does NOT throw on a foreign `this` — it REJECTS, and the rejection's
        // Error carries our injected frame. A synchronous try/catch can't see
        // that, so if the override returned a thenable we attach a rejection
        // scrub. This closes the async stack leak for every method routed
        // through here — present and future — instead of each Promise-returning
        // override having to hand-roll its own `.catch` scrub.
        if (result != null && typeof (result                      ).then === "function") {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          return (result                ).then(undefined, (err         ) => {
            stripExtensionFramesFromStack(err);
            throw err;
          });
        }
        // eslint-disable-next-line @typescript-eslint/no-unsafe-return
        return result;
      } catch (err) {
        // Single choke point for every installOverride-wrapped method: when the
        // wrapped override throws (its own brand/arg error, or the native error
        // it delegates to on a foreign `this`), strip our injected-script frames
        // from the stack so a page can't read the extension id off it (Blink
        // shows a chrome-extension:// frame; Firefox/Safari already anonymize).
        // The scrub early-returns when there's no stack/URL, so the success path
        // and non-leaking engines pay nothing.
        stripExtensionFramesFromStack(err);
        throw err;
      }
    },
  }.method;
}

/**
 * Install an override on a target object's property, preserving the
 * original property descriptor flags and registering the function for
 * toString masking. The override function is disguised as a native function.
 *
 * If the override is a `function` expression (has non-configurable
 * `prototype`), it is automatically wrapped in a method-shorthand so
 * that fingerprinting checks for `prototype`, `[[Construct]]`, class
 * extends, descriptor enumeration, etc. all pass.
 *
 * That wrap is skipped when the value being replaced is itself constructible, so
 * a constructor passed here keeps its `[[Construct]]` rather than being quietly
 * broken. Prefer {@link installConstructorOverride} for constructors anyway —
 * it says so at the call site and handles the statics — and
 * {@link installScrubbedAccessor} for accessors. But the shape is derived from
 * the native, not from which helper you picked, so choosing wrong is no longer
 * fatal. See {@link isConstructible} and GitHub #67/#68/#69.
 */
function installOverride(
  target        ,
  prop        ,
  overrideFn             ,
  nativeLength         
)       {
  const originalDescriptor = Object.getOwnPropertyDescriptor(target, prop);

  // Determine the expected length from the original function if not specified
  let expectedLength = nativeLength ?? 0;
  if (nativeLength === undefined) {
    if (originalDescriptor && typeof originalDescriptor.value === "function") {
      expectedLength = (originalDescriptor.value               ).length;
    } else if (originalDescriptor && typeof originalDescriptor.get === "function") {
      expectedLength = (originalDescriptor.get               ).length;
    }
  }

  // If the function has a non-configurable prototype (i.e. it's a function
  // expression), wrap it in a Proxy-over-arrow to strip [[Construct]] and
  // the prototype property. This makes it indistinguishable from a native
  // method under fingerprinting checks (f, i, j, k, l, m, n tests).
  //
  // Skipped when the value being REPLACED is itself constructible. The native is
  // the ground truth for the shape the replacement must have, and it is sitting
  // right there in `target[prop]` — so derive the method-vs-constructor decision
  // instead of trusting the caller to remember it. Getting it wrong in this
  // direction is not a fingerprinting tell, it breaks the page outright:
  // `new Intl.PluralRules()` throws while every surface probe still looks native.
  // That is what shipped in 2.1.0 (GitHub #67/#68/#69). Constructors should still
  // use `installConstructorOverride` so the call site reads clearly; this check is
  // what makes forgetting to non-fatal.
  let finalFn = overrideFn;
  if ("prototype" in overrideFn && !isConstructible(originalDescriptor?.value)) {
    const protoDesc = Object.getOwnPropertyDescriptor(overrideFn, "prototype");
    if (protoDesc && !protoDesc.configurable) {
      finalFn = stripConstruct(overrideFn);
    }
  }

  // Disguise the override as native BEFORE installing it on the target
  registerOverride(finalFn, prop);
  disguiseAsNative(finalFn, prop, expectedLength);

  if (originalDescriptor) {
    Object.defineProperty(target, prop, {
      value: finalFn,
      configurable: originalDescriptor.configurable,
      enumerable: originalDescriptor.enumerable,
      writable: originalDescriptor.writable,
    });
  } else {
    Object.defineProperty(target, prop, {
      value: finalFn,
      configurable: true,
      enumerable: false,
      writable: true,
    });
  }
}

/**
 * Install an override for a native **constructor** — the constructor twin of
 * {@link installOverride}.
 *
 * Preserves `[[Construct]]` unconditionally, where {@link installOverride}
 * decides by inspecting the value being replaced. Two reasons to prefer this at a
 * constructor call site: it states the intent where a reader will see it, and it
 * does not depend on the native already being installed at `target[prop]` for the
 * inference to have anything to go on.
 *
 * Background on why the distinction matters: {@link stripConstruct} returns a
 * method-shorthand function with no `[[Construct]]` slot, which is exactly right
 * for the prototype *methods* it was written for and exactly wrong for a
 * constructor — the result still reports `typeof "function"` and a `[native code]`
 * `toString()`, but `new X()` throws "is not a constructor". That combination
 * shipped in 2.1.0 and broke real sites (GitHub #67/#68/#69); every surface probe
 * looked native, so only an actual `new` call revealed it.
 *
 * Note that re-pinning `.prototype` afterwards does NOT undo the damage: a
 * function's visible `prototype` property and its internal `[[Construct]]` slot
 * are independent, and the latter can't be restored with `defineProperty`.
 *
 * What this does keep from `installOverride`: registration for `toString`
 * masking, the native `name`/`length` disguise, and the target's original
 * property-descriptor flags. `disguiseAsNative` is safe to use here — it only
 * deletes `prototype` when that property is configurable, which it never is on a
 * function expression.
 *
 * Callers remain responsible for constructor-specific fidelity that varies per
 * API: re-pinning `prototype` to the native one (so `instanceof` and brand checks
 * hold) and copying statics such as `supportedLocalesOf`.
 */
function installConstructorOverride(
  target        ,
  prop        ,
  overrideCtor             ,
  nativeLength         
)       {
  let expectedLength = nativeLength ?? 0;
  if (nativeLength === undefined) {
    const originalDescriptor = Object.getOwnPropertyDescriptor(target, prop);
    if (originalDescriptor && typeof originalDescriptor.value === "function") {
      expectedLength = (originalDescriptor.value               ).length;
    }
  }

  // No stripConstruct: [[Construct]] is the whole point.
  registerOverride(overrideCtor, prop);
  disguiseAsNative(overrideCtor, prop, expectedLength);

  const originalDescriptor = Object.getOwnPropertyDescriptor(target, prop);
  Object.defineProperty(target, prop, {
    value: overrideCtor,
    configurable: originalDescriptor?.configurable ?? true,
    enumerable: originalDescriptor?.enumerable ?? false,
    writable: originalDescriptor?.writable ?? true,
  });
}

/**
 * Give a constructor override the static shape of the native it replaces:
 *
 *  - `prototype` is the native's prototype object, with the native's descriptor
 *    flags (non-writable, non-enumerable, non-configurable on every builtin and
 *    WebIDL interface). A `function` expression's own `prototype` is writable,
 *    so assigning it (as `DateOverride.prototype = …` did) left `Date.prototype`
 *    writable — finding F1 of the real-browser suite.
 *  - Every other own key of the native (statics such as `Date.now`,
 *    `supportedLocalesOf`, `RTCPeerConnection.generateCertificate`) is copied in
 *    the native's own-key order with the native's descriptor flags. `replace`
 *    swaps in an override's value at that key's native position; appending a
 *    replaced static after the copied ones is what moved `Date.parse` (F1). A
 *    plain assignment made the copied static enumerable (F2).
 *  - `[[Prototype]]` is the native's: `Function.prototype` of the native's realm
 *    for builtins, `EventTarget` for `Worker` and `RTCPeerConnection` (F3, F5).
 *  - `native.prototype.constructor` points at the override, as
 *    `X.prototype.constructor === X` holds natively (F2).
 *
 * Call after {@link disguiseAsNative} (or another `length`/`name` fix). The
 * override must be a strict-mode `function` expression or declaration, whose own
 * keys start as `length`, `name`, `prototype`. V8's native constructors start
 * with the same three keys, so copying the rest in order reproduces V8's list.
 * SpiderMonkey's don't: Firefox lists the statics first and `prototype`,
 * `length`, `name` last (native `Date` is `UTC, parse, now, prototype, length,
 * name`), so the override's own-key order differs from Firefox's native order.
 * That is a known gap, not yet compared in the real-browser suite, which runs
 * Chromium only. Each step is best-effort: a step that throws leaves the rest in
 * place.
 */
function mirrorConstructorShape(
  override             ,
  native             ,
  replace                          = {}
)       {
  const nativeProto = (native                                     ).prototype;
  try {
    const protoDesc = Object.getOwnPropertyDescriptor(native, "prototype");
    Object.defineProperty(override, "prototype", {
      value: nativeProto,
      writable: protoDesc?.writable ?? false,
      enumerable: protoDesc?.enumerable ?? false,
      configurable: protoDesc?.configurable ?? false,
    });
  } catch {
    // Only reachable if `prototype` was already made non-writable — leave it.
  }
  for (const key of Reflect.ownKeys(native)) {
    if (key === "length" || key === "name" || key === "prototype") continue;
    const desc = Object.getOwnPropertyDescriptor(native, key);
    if (!desc) continue;
    try {
      if (typeof key === "string" && Object.prototype.hasOwnProperty.call(replace, key)) {
        Object.defineProperty(override, key, { ...desc, value: replace[key] });
      } else {
        Object.defineProperty(override, key, desc);
      }
    } catch {
      // A non-configurable own key on the override already — leave it.
    }
  }
  try {
    Object.setPrototypeOf(override, Object.getPrototypeOf(native)                 );
  } catch {
    // Non-extensible override — not expected for a fresh function.
  }
  if (nativeProto) {
    try {
      const ctorDesc = Object.getOwnPropertyDescriptor(nativeProto, "constructor");
      if (ctorDesc && "value" in ctorDesc && ctorDesc.value === native) {
        Object.defineProperty(nativeProto, "constructor", { ...ctorDesc, value: override });
      }
    } catch {
      // Frozen prototype — leave the native constructor in place.
    }
  }
}

/**
 * Install an accessor (getter and/or setter) override — the accessor twin of
 * {@link installOverride}.
 *
 * Both the getter and setter are wrapped with {@link stripConstruct}, exactly
 * like method overrides, so:
 *  - they share the one wrapper implementation (no second copy of the
 *    `Reflect.apply` + stack-scrub logic to keep in sync), and
 *  - a foreign-`this` call that makes the native fallback throw has our
 *    injected-script frames stripped from the error — closing the extension-id
 *    stack leak for accessors the same way it's closed for methods.
 *
 * The wrapper is method-shorthand, so the installed accessor has no `prototype`
 * and no `[[Construct]]` — matching a native accessor's shape (an improvement
 * over a bare function-expression getter, which carries a `prototype`).
 *
 * Descriptor flags are copied from the target's existing descriptor so the
 * result matches the native WebIDL shape without hardcoding it. Every override
 * installed through this path is scrubbed by construction — there is no list to
 * keep up to date.
 */
function installScrubbedAccessor(
  target        ,
  prop        ,
  accessors                                          
)       {
  const originalDescriptor = Object.getOwnPropertyDescriptor(target, prop);
  const descriptor                     = {
    configurable: originalDescriptor?.configurable ?? true,
    enumerable: originalDescriptor?.enumerable ?? true,
  };
  if (accessors.get) {
    const wrappedGet = stripConstruct(accessors.get);
    // The MASK name drops the `get ` prefix on engines whose native accessors do
    // (SpiderMonkey); the `.name` keeps it on every engine. See accessorMaskName.
    registerOverride(wrappedGet, accessorMaskName("get", prop));
    disguiseAsNative(wrappedGet, `get ${prop}`, 0);
    descriptor.get = wrappedGet                 ;
  }
  if (accessors.set) {
    const wrappedSet = stripConstruct(accessors.set);
    registerOverride(wrappedSet, accessorMaskName("set", prop));
    disguiseAsNative(wrappedSet, `set ${prop}`, 1);
    descriptor.set = wrappedSet                            ;
  }
  Object.defineProperty(target, prop, descriptor);
}

/**
 * Install the `Function.prototype.toString` override.
 *
 * Must be called before any other module registers overrides, so that
 * all subsequent `registerOverride` calls are masked by the patched toString.
 */
function initFunctionMasking()       {
  // Derive the engine-specific "[native code]" surround format by
  // splitting a known-native function's toString output. Chrome/V8
  // returns "function Number() { [native code] }" (single line) and
  // Firefox/SpiderMonkey returns "function Number() {\n    [native
  // code]\n}" (multi-line, 4-space indent). CreepJS's getClientCode
  // reconstructs the expected string using this same split, so our
  // mask must match whatever shape the host engine produces or we
  // get flagged as "non-native code" in their "code:" worker hash.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment
  const numberSrc         = (originalCall       ).call(originalFunctionToString, Number);
  const splitParts = numberSrc.split("Number");
  const nativeP1 = splitParts[0] ?? "function ";
  const nativeP2 = splitParts[1] ?? "() { [native code] }";

  // Method shorthand has no `prototype`, no `[[Construct]]`, and
  // `.arguments`/`.caller` throw TypeError — matching native methods
  // without using Proxy (which Firefox detects).
  // All logic is inlined to avoid extra stack frames in Chrome's TypeError
  // traces (arkenfox getNewObjectToStringTypeErrorLie / test "o").
  // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: method shorthand destructuring for anti-fingerprint (no prototype/[[Construct]])
  const toStringMethod = {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    toString(         )         {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      const nativeName = overrideRegistry.get(this);
      if (nativeName !== undefined) {
        return nativeP1 + nativeName + nativeP2;
      }
      // Delegate every non-masked receiver to the original native toString.
      // For a valid function this returns its native source string; for a
      // receiver the native toString rejects (e.g. a non-function `this` — the
      // `const f = x.toString; f()` detach pattern a fingerprinter uses) the
      // engine throws its genuine TypeError, carrying the authentic
      // `at Object.toString (<anonymous>)` builtin frame and per-engine message.
      // We then scrub only our injected-script frame from that error's stack so
      // a page can't read the extension id off it.
      //
      // Delegating — rather than throwing our own `new TypeError` — is the whole
      // point: a hand-thrown error has NO native builtin frame, so scrubbing our
      // frame would leave the stack one frame short of what a clean browser
      // produces, which is itself a tell. Delegate + scrub reproduces the native
      // stack exactly (verified against the extension-off stack). This mirrors
      // the delegate-then-scrub pattern every other override path already uses
      // (see reproduceNativeGeoError, the permissions query override, and the
      // stripConstruct wrapper).
      try {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
        return (originalCall       ).call(originalFunctionToString, this);
      } catch (err) {
        stripExtensionFramesFromStack(err);
        throw err;
      }
    },
  }.toString;
  registerOverride(toStringMethod, "toString");
  disguiseAsNative(toStringMethod, "toString", 0);
  Function.prototype.toString = toStringMethod;
}


Object.defineProperty(exports,"stripExtensionFramesFromStack",{enumerable:true,get:()=>stripExtensionFramesFromStack});
Object.defineProperty(exports,"getSelfScriptUrl",{enumerable:true,get:()=>getSelfScriptUrl});
Object.defineProperty(exports,"registerOverride",{enumerable:true,get:()=>registerOverride});
Object.defineProperty(exports,"accessorMaskName",{enumerable:true,get:()=>accessorMaskName});
Object.defineProperty(exports,"disguiseAsNative",{enumerable:true,get:()=>disguiseAsNative});
Object.defineProperty(exports,"isConstructible",{enumerable:true,get:()=>isConstructible});
Object.defineProperty(exports,"stripConstruct",{enumerable:true,get:()=>stripConstruct});
Object.defineProperty(exports,"installOverride",{enumerable:true,get:()=>installOverride});
Object.defineProperty(exports,"installConstructorOverride",{enumerable:true,get:()=>installConstructorOverride});
Object.defineProperty(exports,"mirrorConstructorShape",{enumerable:true,get:()=>mirrorConstructorShape});
Object.defineProperty(exports,"installScrubbedAccessor",{enumerable:true,get:()=>installScrubbedAccessor});
Object.defineProperty(exports,"initFunctionMasking",{enumerable:true,get:()=>initFunctionMasking});
},
"src/content/injected/date-constructor.ts":function(exports,require){
"use strict";
const {OriginalDate:CapturedOriginalDate}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {isAmbiguousDateString,computeEpochAdjustment}=require("src/content/injected/timezone-helpers.ts");
const {registerOverride,disguiseAsNative,mirrorConstructorShape,stripExtensionFramesFromStack}=require("src/content/injected/function-masking.ts");
const {seedFromBootstrap}=require("src/content/injected/bootstrap.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Date constructor and Date.parse overrides.
 *
 * Replaces a realm's `Date` with a spoofing-aware constructor that adjusts
 * epoch values for ambiguous date strings and multi-argument calls. Also
 * overrides `Date.parse` with the same adjustment logic.
 *
 * Exposes two entry points:
 *   - `installDateConstructor()` — installs on the top-level realm
 *     (`globalThis`), closing the document_start race via the bootstrap
 *     seed hook.
 *   - `installDateConstructorOn(realm)` — realm-parameterized installer.
 *     The iframe patcher calls this against each same-origin iframe
 *     realm, so the top-level and iframe realms share ONE implementation
 *     and cannot drift apart.
 */






const logger = createLogger("INJ");

/**
 * A realm's Date environment. `target` is the global object whose `Date`
 * property gets replaced (`globalThis` for the top-level realm, the iframe
 * window for iframe realms); `originalDate` is that realm's native `Date`
 * constructor captured before the swap; `functionProto` is that realm's
 * `Function.prototype` (so `Object.getPrototypeOf(Date)` matches native);
 * `seed` is an optional per-call hook run at the top of the constructor —
 * the top-level realm passes `seedFromBootstrap` to close the
 * document_start race, iframe realms are patched after bootstrap so they
 * omit it.
 */
                                       
                 
                                
                        
                    
 

/**
 * Install the Date constructor + Date.parse overrides on the supplied
 * realm. Replaces `realm.target.Date` with a spoofing-aware constructor,
 * copies all static methods, fixes prototype/constructor references, and
 * registers everything for toString masking.
 */
function installDateConstructorOn(realm                      )       {
  const { target, functionProto } = realm;
  const seed = realm.seed;
  // The realm's native Date + Date.parse, captured before the swap. Named
  // `OriginalDate` locally so the shared body below reads identically for
  // every realm.
  const OriginalDate = realm.originalDate;
  const OriginalDateParse = OriginalDate.parse.bind(OriginalDate);

  // ── Date constructor override ────────────────────────────────────────

  /**
   * Intercepts string and multi-argument calls, detects ambiguous inputs,
   * and adjusts the resulting epoch by the difference between the real and
   * spoofed UTC offsets. Delegates entirely to OriginalDate when spoofing
   * is disabled or for non-ambiguous inputs.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function DateOverride(           ...args       )      {
    // Scrub our injected frames from any native throw (e.g. `new Date(Symbol())`
    // / BigInt coercion) so the extension id can't be read off the stack. This
    // raw constructor bypasses the stripConstruct scrub net (a constructor can't
    // be a method-shorthand), so the scrub lives inline here.
    try {
      // Close the document_start race for `new Date()` snapshots taken in the
      // page's first script — seed from the early bootstrap global if present
      // (Firefox). No-op once seeded or once the settings event has arrived.
      // Iframe realms pass no seed (patched after bootstrap).
      seed?.();

      // Capture new.target so subclassing / Reflect.construct preserve the
      // caller's prototype (native fidelity). Undefined ⇒ called without `new`.
      const nt                          = new.target                           ;

      // Called as function (without new) — return current time string.
      //
      // Native `Date()` returns a string of the current time formatted
      // in the SYSTEM timezone. If we passed through to the native we'd
      // produce a system-zone string here while `new Date().toString()`
      // produces a SPOOFED-zone string (because the instance's
      // `.toString()` goes through our overridden Date.prototype.toString).
      //
      // That inconsistency is detectable: CreepJS's `valid.date` check
      // compares `new Date() == Date()`, and the two sides coerce to
      // strings with different timezone labels when system ≠ spoofed.
      //
      // Fix: construct a pristine instance and stringify it through the
      // same prototype chain that `new Date()` uses — our spoofed
      // toString formats in the spoofed zone, so both sides agree.
      if (!nt) {
        if (!__state.spoofingEnabled || !__state.timezoneData) {
          return OriginalDate();
        }
        return new OriginalDate().toString();
      }

      // Construct through `new.target` so `class X extends Date {}` and
      // `Reflect.construct(Date, args, X)` yield an instance with X.prototype,
      // exactly like native. For the ordinary `new Date(...)` case nt is
      // DateOverride itself, whose prototype IS OriginalDate.prototype — so the
      // result is identical to `new OriginalDate(...)`.
      const construct = (ctorArgs                        )         =>
        Reflect.construct(
          OriginalDate                                              ,
          ctorArgs,
          nt                                              
        );

      // When spoofing is disabled, delegate (still honoring new.target).
      if (!__state.spoofingEnabled || !__state.timezoneData) {
        return construct(args);
      }

      // No arguments — current time
      if (args.length === 0) {
        return construct([]);
      }

      // Single argument
      if (args.length === 1) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const arg = args[0];

        // Single numeric argument — absolute epoch, no adjustment
        if (typeof arg === "number") {
          return construct([arg]);
        }

        // Single string argument
        if (typeof arg === "string") {
          try {
            const parsed = new OriginalDate(arg);
            // If unparseable (NaN), construct an invalid Date (with nt.prototype)
            if (isNaN(parsed.getTime())) {
              return construct([arg]);
            }
            // If ambiguous, apply epoch adjustment
            if (isAmbiguousDateString(arg)) {
              const adjustment = computeEpochAdjustment(
                parsed,
                __state.timezoneData.identifier,
                __state.timezoneData.offset
              );
              logger.trace("Date constructor (string): epoch adjustment", {
                input: arg,
                adjustment,
                original: parsed.getTime(),
                adjusted: parsed.getTime() + adjustment,
              });
              return construct([parsed.getTime() + adjustment]);
            }
            // Explicit timezone string — pass through
            return construct([arg]);
          } catch {
            // Fall back to original behavior on error
            return construct([arg]);
          }
        }

        // Any other single argument (Date object, null, undefined, boolean, etc.)
        return construct([arg]);
      }

      // Multi-argument (2+): year, month, [day, hours, minutes, seconds, ms]
      const multiArgs                         = [
        args[0],
        args[1],
        args.length > 2 ? args[2] : 1,
        args.length > 3 ? args[3] : 0,
        args.length > 4 ? args[4] : 0,
        args.length > 5 ? args[5] : 0,
        args.length > 6 ? args[6] : 0,
      ];
      try {
        const parsed = Reflect.construct(
          OriginalDate                                              ,
          multiArgs
        )        ;
        const adjustment = computeEpochAdjustment(
          parsed,
          __state.timezoneData.identifier,
          __state.timezoneData.offset
        );
        logger.trace("Date constructor (multi-arg): epoch adjustment", {
          input: args,
          adjustment,
          original: parsed.getTime(),
          adjusted: parsed.getTime() + adjustment,
        });
        return construct([parsed.getTime() + adjustment]);
      } catch {
        // Fall back to original behavior on error
        return construct(multiArgs);
      }
    } catch (err) {
      stripExtensionFramesFromStack(err);
      throw err;
    }
  }

  // ── Date.parse override ──────────────────────────────────────────────

  /**
   * Applies the same ambiguous-string adjustment as the Date constructor
   * override, returning the corrected epoch number.
   */
  const dateParseOverride = (str        )         => {
    try {
      // When spoofing is disabled, delegate entirely to OriginalDateParse
      if (!__state.spoofingEnabled || !__state.timezoneData) {
        return OriginalDateParse(str);
      }

      try {
        const epoch = OriginalDateParse(str);
        // If unparseable, return NaN
        if (isNaN(epoch)) {
          return NaN;
        }
        // If ambiguous, apply epoch adjustment
        if (isAmbiguousDateString(str)) {
          const parsed = new OriginalDate(epoch);
          const adjustment = computeEpochAdjustment(
            parsed,
            __state.timezoneData.identifier,
            __state.timezoneData.offset
          );
          logger.trace("Date.parse: epoch adjustment", {
            input: str,
            adjustment,
            original: epoch,
            adjusted: epoch + adjustment,
          });
          return epoch + adjustment;
        }
        // Explicit timezone string — pass through
        return epoch;
      } catch {
        // Fall back to original behavior on error
        return OriginalDateParse(str);
      }
    } catch (err) {
      stripExtensionFramesFromStack(err);
      throw err;
    }
  };

  // ── Install Date constructor override and preserve static methods/prototype ──
  // Fix name property: "DateOverride" → "Date"
  Object.defineProperty(DateOverride, "name", {
    value: "Date",
    configurable: true,
    enumerable: false,
    writable: false,
  });
  // Fix length property to match native Date.length (7)
  Object.defineProperty(DateOverride, "length", {
    value: 7,
    configurable: true,
    enumerable: false,
    writable: false,
  });
  // Disguise dateParseOverride BEFORE installing it on DateOverride
  registerOverride(dateParseOverride, "parse");
  disguiseAsNative(dateParseOverride, "parse", 1);
  // Native `prototype` (non-writable, so `instanceof` holds and the descriptor
  // matches), every static in native order with `parse` replaced in place,
  // [[Prototype]] = this realm's Function.prototype, and
  // `Date.prototype.constructor === Date`.
  mirrorConstructorShape(DateOverride               , OriginalDate, {
    parse: dateParseOverride,
  });
  // `functionProto` is what mirrorConstructorShape just set (the native Date's
  // [[Prototype]]); kept explicit for callers that pass it.
  Object.setPrototypeOf(DateOverride, functionProto);
  // Replace the realm's Date constructor
  (target                                      ).Date = DateOverride           ;
  // Register overrides for toString masking
  registerOverride(DateOverride               , "Date");
  // Register static methods — fingerprinters check Date.now.toString() after the constructor swap
  registerOverride((DateOverride                              ).now, "now");
  registerOverride((DateOverride                              ).UTC, "UTC");
}

/**
 * Install the Date constructor + Date.parse overrides on the top-level
 * realm (`globalThis`), passing the bootstrap seed hook to close the
 * document_start race.
 */
function installDateConstructor()       {
  installDateConstructorOn({
    target: globalThis,
    originalDate: CapturedOriginalDate,
    functionProto: Function.prototype,
    seed: seedFromBootstrap,
  });
}


Object.defineProperty(exports,"installDateConstructorOn",{enumerable:true,get:()=>installDateConstructorOn});
Object.defineProperty(exports,"installDateConstructor",{enumerable:true,get:()=>installDateConstructor});
},
"src/content/injected/date-getters.ts":function(exports,require){
"use strict";
const {componentsViaShortOffset,originalGetHours,originalGetMinutes,originalGetSeconds,originalGetMilliseconds,originalGetDate,originalGetDay,originalGetMonth,originalGetFullYear}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {installOverride}=require("src/content/injected/function-masking.ts");
const {resolvePartsForDate,getLocalDateViaOffset,WEEKDAY_TO_NUMBER}=require("src/content/injected/timezone-helpers.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Date getter overrides.
 *
 * Overrides `getHours`, `getMinutes`, `getSeconds`, `getMilliseconds`,
 * `getDate`, `getDay`, `getMonth`, and `getFullYear` to return values
 * in the spoofed timezone when protection is enabled.
 *
 * Exposes two entry points:
 *   - `installDateGetterOverrides()` — installs on the top-level
 *     `Date.prototype` using the originals captured in `state.ts`. Called
 *     from `index.ts` at module init.
 *   - `installDateGetterOverridesOn(proto, originals)` — installs on an
 *     arbitrary `Date.prototype` using a caller-supplied originals bag.
 *     Called from `iframe-patching.ts` against each same-origin iframe
 *     realm, so the iframe's Date.prototype receives the same overrides
 *     as the top-level one. A single implementation, two call sites.
 *
 * When `componentsViaShortOffset` is true (V8, JavaScriptCore), we shift the
 * epoch via getIntlBasedOffset and read UTC methods on the shifted date,
 * matching how those engines compute local time.
 *
 * On SpiderMonkey, native getters match formatToParts, so we use
 * resolvePartsForDate.
 *
 * Both paths keep the full seconds of a pre-standard-time offset, as every
 * engine's native getters do. The precision of `getTimezoneOffset` is a
 * separate decision (`nativeFractionalOffset`) and doesn't affect these.
 */





const logger = createLogger("INJ");

/**
 * Bag of original `Date.prototype` getter references for a single realm.
 *
 * Each `install*OverridesOn` variant accepts one of these so that when an
 * override falls back (because spoofing is disabled, the offset resolution
 * failed, or the handler threw), it calls into THAT realm's native method
 * rather than the top-level realm's. Keeps each realm self-contained:
 * pristine iframe Dates that somehow reach a top-level fallback path don't
 * accidentally cross realms on the fallback call.
 */
                                      
                                   
                                     
                                     
                                          
                                  
                                 
                                   
                                      
 

/**
 * Install Date getter overrides on the supplied `Date.prototype`.
 *
 * Shared by `installDateGetterOverrides()` (top level) and the iframe
 * patcher (per iframe realm).
 */
function installDateGetterOverridesOn(proto        , originals                     )       {
  // Override getHours
  try {
    installOverride(proto, "getHours", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const val = local.getUTCHours();
            logger.trace("getHours: spoofed", this.getTime(), true, val);
            return val;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            logger.trace("getHours: spoofed", this.getTime(), false, parts.hour);
            return parts.hour;
          }
        }
        logger.debug("getHours: fallback", "spoofing disabled");
        return originals.getHours.call(this);
      } catch {
        logger.debug("getHours: fallback", "error");
        return originals.getHours.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }

  // Override getMinutes
  try {
    installOverride(proto, "getMinutes", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const val = local.getUTCMinutes();
            logger.trace("getMinutes: spoofed", this.getTime(), true, val);
            return val;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            logger.trace("getMinutes: spoofed", this.getTime(), false, parts.minute);
            return parts.minute;
          }
        }
        logger.debug("getMinutes: fallback", "spoofing disabled");
        return originals.getMinutes.call(this);
      } catch {
        logger.debug("getMinutes: fallback", "error");
        return originals.getMinutes.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }

  // Override getSeconds
  try {
    installOverride(proto, "getSeconds", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const val = local.getUTCSeconds();
            logger.trace("getSeconds: spoofed", this.getTime(), true, val);
            return val;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            logger.trace("getSeconds: spoofed", this.getTime(), false, parts.second);
            return parts.second;
          }
        }
        logger.debug("getSeconds: fallback", "spoofing disabled");
        return originals.getSeconds.call(this);
      } catch {
        logger.debug("getSeconds: fallback", "error");
        return originals.getSeconds.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }

  // Override getMilliseconds — timezone-independent, always passthrough
  // but routed through installOverride so it's toString-masked in the
  // override registry.
  try {
    installOverride(proto, "getMilliseconds", function (          )         {
      try {
        return originals.getMilliseconds.call(this);
      } catch {
        return originals.getMilliseconds.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }

  // Override getDate (day of month)
  try {
    installOverride(proto, "getDate", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const val = local.getUTCDate();
            logger.trace("getDate: spoofed", this.getTime(), true, val);
            return val;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            logger.trace("getDate: spoofed", this.getTime(), false, parts.day);
            return parts.day;
          }
        }
        logger.debug("getDate: fallback", "spoofing disabled");
        return originals.getDate.call(this);
      } catch {
        logger.debug("getDate: fallback", "error");
        return originals.getDate.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }

  // Override getDay (day of week, 0=Sun..6=Sat)
  try {
    installOverride(proto, "getDay", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const val = local.getUTCDay();
            logger.trace("getDay: spoofed", this.getTime(), true, val);
            return val;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            const val = WEEKDAY_TO_NUMBER[parts.weekday];
            logger.trace("getDay: spoofed", this.getTime(), false, val);
            return val;
          }
        }
        logger.debug("getDay: fallback", "spoofing disabled");
        return originals.getDay.call(this);
      } catch {
        logger.debug("getDay: fallback", "error");
        return originals.getDay.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }

  // Override getMonth (0-indexed: 0=Jan..11=Dec)
  try {
    installOverride(proto, "getMonth", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const val = local.getUTCMonth();
            logger.trace("getMonth: spoofed", this.getTime(), true, val);
            return val;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            const val = parts.month - 1;
            logger.trace("getMonth: spoofed", this.getTime(), false, val);
            return val;
          }
        }
        logger.debug("getMonth: fallback", "spoofing disabled");
        return originals.getMonth.call(this);
      } catch {
        logger.debug("getMonth: fallback", "error");
        return originals.getMonth.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }

  // Override getFullYear
  try {
    installOverride(proto, "getFullYear", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const val = local.getUTCFullYear();
            logger.trace("getFullYear: spoofed", this.getTime(), true, val);
            return val;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            logger.trace("getFullYear: spoofed", this.getTime(), false, parts.year);
            return parts.year;
          }
        }
        logger.debug("getFullYear: fallback", "spoofing disabled");
        return originals.getFullYear.call(this);
      } catch {
        logger.debug("getFullYear: fallback", "error");
        return originals.getFullYear.call(this);
      }
    });
  } catch {
    // Failed to override — original remains in place
  }
}

/**
 * Install Date getter overrides on the top-level `Date.prototype`.
 *
 * Convenience wrapper for the top-level realm — uses the originals
 * captured at module load in `state.ts`.
 */
function installDateGetterOverrides()       {
  installDateGetterOverridesOn(Date.prototype, {
    getHours: originalGetHours,
    getMinutes: originalGetMinutes,
    getSeconds: originalGetSeconds,
    getMilliseconds: originalGetMilliseconds,
    getDate: originalGetDate,
    getDay: originalGetDay,
    getMonth: originalGetMonth,
    getFullYear: originalGetFullYear,
  });
}


Object.defineProperty(exports,"installDateGetterOverridesOn",{enumerable:true,get:()=>installDateGetterOverridesOn});
Object.defineProperty(exports,"installDateGetterOverrides",{enumerable:true,get:()=>installDateGetterOverrides});
},
"src/content/injected/date-setters.ts":function(exports,require){
"use strict";
const {OriginalDate,originalGetMilliseconds,originalSetHours,originalSetMinutes,originalSetSeconds,originalSetDate,originalSetMonth,originalSetFullYear,originalSetTime}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {installOverride}=require("src/content/injected/function-masking.ts");
const {resolvePartsForDate,getIntlBasedOffset}=require("src/content/injected/timezone-helpers.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Date setter overrides.
 *
 * The component getters (`getHours`, `getMinutes`, `getDate`, ...) all
 * re-derive their result in the spoofed zone. Without matching setter
 * overrides, the pair is inconsistent: `setHours(H)` writes to the
 * underlying epoch as if `H` were in the real system zone, but
 * `getHours()` reads it back in the spoofed zone — the result of the
 * read disagrees with the value just written.
 *
 * This module overrides `setHours`, `setMinutes`, `setSeconds`,
 * `setDate`, `setMonth`, and `setFullYear` to interpret their
 * arguments in the spoofed zone, so set/get round-trips agree. The
 * multi-argument forms (`setHours(h, m?, s?, ms?)`, etc.) preserve the
 * same "keep current component when argument is omitted" semantics as
 * the native setters, but "current" is resolved in the spoofed zone.
 *
 * `setMilliseconds` is timezone-independent, so we don't override it —
 * the native setter already round-trips against our passthrough
 * `getMilliseconds`. `setTime` is an absolute UTC epoch write with no
 * timezone interpretation; it's also left native.
 *
 * Exposes two entry points:
 *   - `installDateSetterOverrides()` — installs on the top-level
 *     `Date.prototype` using the originals captured in `state.ts`.
 *   - `installDateSetterOverridesOn(proto, originals)` — installs on an
 *     arbitrary `Date.prototype` using a caller-supplied originals bag.
 *     Called by the iframe patcher against each same-origin iframe's
 *     Date.prototype so the iframe-realm setters match the top-level
 *     semantics.
 *
 * DST safety: the spoofed-offset estimate is refined against the final
 * UTC instant using the same two-pass pattern as
 * `computeEpochAdjustment` in `timezone-helpers.ts`.
 */





const logger = createLogger("INJ");

/**
 * Bag of original `Date.prototype` setter references for a single realm.
 *
 * The spoofed setters delegate to these in three situations:
 *   1. Spoofing disabled — direct passthrough to the native setter.
 *   2. Offset resolution failed — fall through so the Date keeps the
 *      semantics native would have produced.
 *   3. Our handler threw — defensive fall through.
 *
 * `setTime` is included because the spoofed setter path uses it as the
 * final "commit" step (writing the computed UTC epoch into the Date's
 * internal `[[DateValue]]`). Capturing it in the originals bag means
 * the top-level spoofed setter uses the top-level native setTime and
 * an iframe-realm spoofed setter uses the iframe's native setTime — no
 * cross-realm call on the write path.
 *
 * `getMilliseconds` is here so the "keep current ms when the caller
 * omits it" branch of the spec-defined multi-arg setter semantics can
 * read through THAT realm's native getter rather than the top-level's.
 */
                                      
                                                                                   
                                                                         
                                                             
                                             
                                                          
                                                                         
                                                 
                                          
 

/**
 * Compute the UTC epoch that, when interpreted in the spoofed zone,
 * yields the given wall-clock components. Refines the zone offset
 * against the final instant to absorb DST transitions.
 *
 * @param year   Full year (e.g. 2026). Years in the range [0, 99] are
 *   treated as literal years (not 1900 + year) to match native
 *   `Date.prototype.setFullYear` semantics, which differ from
 *   `Date.UTC`'s two-digit adjustment.
 * @param month  0-indexed month (0 = January, 11 = December)
 * @param day    Day of month (1-31)
 * @param hour   Hour (0-23)
 * @param minute Minute (0-59)
 * @param second Second (0-59)
 * @param ms     Millisecond (0-999)
 * @param timezoneId  IANA spoofed zone identifier
 * @param fallbackOffset  Fallback offset in minutes east of UTC
 * @returns the UTC epoch in milliseconds
 */
function composeUtcFromSpoofedLocal(
  year        ,
  month        ,
  day        ,
  hour        ,
  minute        ,
  second        ,
  ms        ,
  timezoneId        ,
  fallbackOffset        
)         {
  // If any component is non-finite, propagate NaN (matches native setter
  // behaviour — setHours(undefined) on native yields a NaN epoch).
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    !Number.isFinite(hour) ||
    !Number.isFinite(minute) ||
    !Number.isFinite(second) ||
    !Number.isFinite(ms)
  ) {
    return NaN;
  }

  // Step 1: rawUtc is the UTC epoch corresponding to the given wall-clock
  // components if the zone were UTC.
  //
  // `Date.UTC(year, ...)` applies a 1900+year adjustment when year is in
  // [0, 99]. `setFullYear` and friends do NOT. To match native setter
  // semantics for the small-year edge case, compute the UTC epoch for a
  // larger year first, then subtract the year delta in full-year
  // increments using setUTCFullYear on an intermediate Date.
  let rawUtc        ;
  if (year >= 0 && year <= 99) {
    const tmp = new OriginalDate(OriginalDate.UTC(2000, month, day, hour, minute, second, ms));
    // setUTCFullYear accepts any integer year without the 1900 adjustment.
    tmp.setUTCFullYear(Math.trunc(year));
    rawUtc = tmp.getTime();
  } else {
    rawUtc = OriginalDate.UTC(year, month, day, hour, minute, second, ms);
  }
  if (!Number.isFinite(rawUtc)) {
    return NaN;
  }

  // Step 2: subtract the spoofed offset to get the actual UTC instant for
  // the same wall-clock components in the spoofed zone.
  const probe1 = new OriginalDate(rawUtc - fallbackOffset * 60000);
  let offset = getIntlBasedOffset(probe1, timezoneId, fallbackOffset);
  let utcEpoch = rawUtc - offset * 60000;

  // Step 3: DST refinement. The offset we just used was an estimate —
  // re-resolve at the computed instant and, if it differs, recompute
  // once more. One refinement suffices for every IANA transition; the
  // spring-forward / fall-back deltas are at most 60 minutes and the
  // same two-pass converges.
  const probe2 = new OriginalDate(utcEpoch);
  const refined = getIntlBasedOffset(probe2, timezoneId, fallbackOffset);
  if (refined !== offset) {
    offset = refined;
    utcEpoch = rawUtc - offset * 60000;
  }

  return utcEpoch;
}

/** Convert an argument to a number the same way the spec's ToNumber step does. */
function toSetterNumber(value         )         {
  return Number(value);
}

/**
 * Forward a setter passthrough using the caller's original arguments.
 *
 * Using `.apply` with the exact arity the caller supplied avoids the
 * "present undefined coerces to NaN" footgun that poisons the Date
 * when trailing optional args aren't forwarded as they were received.
 * For example, `date.setHours(7)` must forward as arity-1, not
 * arity-4 with three `undefined`s — native reads absent args as "keep
 * current component" but a present `undefined` as NaN.
 */
function passthrough(
  fn                                          ,
  self      ,
  args            
)         {
  // Cast to a broad apply signature so TypeScript accepts the
  // variadic-arity forward (native setters require at least one
  // typed arg in their declaration, but here we may forward zero).
  const applyable = fn                
                                                               
   ;
  return applyable.apply(self, args);
}

/**
 * Install Date setter overrides on the supplied `Date.prototype`.
 *
 * Shared by `installDateSetterOverrides()` (top level) and the iframe
 * patcher (per iframe realm).
 */
function installDateSetterOverridesOn(proto        , originals                     )       {
  // ── setHours(h, m?, s?, ms?) ─────────────────────────────────────────
  try {
    installOverride(
      proto,
      "setHours",
      function (            h         , m         , s         , ms         )         {
        // Forward only as many arguments as the caller supplied. Native
        // setters interpret omitted trailing args as "keep current"; a
        // present `undefined` coerces to NaN and poisons the Date value.
        // eslint-disable-next-line prefer-rest-params
        const argsIn = arguments;
        try {
          if (!__state.spoofingEnabled || !__state.timezoneData) {
            return passthrough(originals.setHours, this, argsIn);
          }
          const epoch = this.getTime();
          if (isNaN(epoch)) {
            return NaN;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (!parts) {
            return passthrough(originals.setHours, this, argsIn);
          }
          const newHour = toSetterNumber(h);
          const newMinute = argsIn.length >= 2 ? toSetterNumber(m) : parts.minute;
          const newSecond = argsIn.length >= 3 ? toSetterNumber(s) : parts.second;
          const newMs =
            argsIn.length >= 4 ? toSetterNumber(ms) : originals.getMilliseconds.call(this);
          const newEpoch = composeUtcFromSpoofedLocal(
            parts.year,
            parts.month - 1,
            parts.day,
            newHour,
            newMinute,
            newSecond,
            newMs,
            __state.timezoneData.identifier,
            __state.timezoneData.offset
          );
          originals.setTime.call(this, newEpoch);
          logger.trace("setHours: spoofed write", {
            from: epoch,
            to: newEpoch,
            h: newHour,
            m: newMinute,
            s: newSecond,
            ms: newMs,
          });
          return newEpoch;
        } catch (error) {
          logger.error("Error in setHours override:", error);
          return passthrough(originals.setHours, this, argsIn);
        }
      },
      4
    );
  } catch (error) {
    logger.error("Failed to override Date.setHours:", error);
  }

  // ── setMinutes(m, s?, ms?) ───────────────────────────────────────────
  try {
    installOverride(
      proto,
      "setMinutes",
      function (            m         , s         , ms         )         {
        // eslint-disable-next-line prefer-rest-params
        const argsIn = arguments;
        try {
          if (!__state.spoofingEnabled || !__state.timezoneData) {
            return passthrough(originals.setMinutes, this, argsIn);
          }
          const epoch = this.getTime();
          if (isNaN(epoch)) return NaN;
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (!parts) {
            return passthrough(originals.setMinutes, this, argsIn);
          }
          const newMinute = toSetterNumber(m);
          const newSecond = argsIn.length >= 2 ? toSetterNumber(s) : parts.second;
          const newMs =
            argsIn.length >= 3 ? toSetterNumber(ms) : originals.getMilliseconds.call(this);
          const newEpoch = composeUtcFromSpoofedLocal(
            parts.year,
            parts.month - 1,
            parts.day,
            parts.hour,
            newMinute,
            newSecond,
            newMs,
            __state.timezoneData.identifier,
            __state.timezoneData.offset
          );
          originals.setTime.call(this, newEpoch);
          return newEpoch;
        } catch (error) {
          logger.error("Error in setMinutes override:", error);
          return passthrough(originals.setMinutes, this, argsIn);
        }
      },
      3
    );
  } catch (error) {
    logger.error("Failed to override Date.setMinutes:", error);
  }

  // ── setSeconds(s, ms?) ───────────────────────────────────────────────
  try {
    installOverride(
      proto,
      "setSeconds",
      function (            s         , ms         )         {
        // eslint-disable-next-line prefer-rest-params
        const argsIn = arguments;
        try {
          if (!__state.spoofingEnabled || !__state.timezoneData) {
            return passthrough(originals.setSeconds, this, argsIn);
          }
          const epoch = this.getTime();
          if (isNaN(epoch)) return NaN;
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (!parts) {
            return passthrough(originals.setSeconds, this, argsIn);
          }
          const newSecond = toSetterNumber(s);
          const newMs =
            argsIn.length >= 2 ? toSetterNumber(ms) : originals.getMilliseconds.call(this);
          const newEpoch = composeUtcFromSpoofedLocal(
            parts.year,
            parts.month - 1,
            parts.day,
            parts.hour,
            parts.minute,
            newSecond,
            newMs,
            __state.timezoneData.identifier,
            __state.timezoneData.offset
          );
          originals.setTime.call(this, newEpoch);
          return newEpoch;
        } catch (error) {
          logger.error("Error in setSeconds override:", error);
          return passthrough(originals.setSeconds, this, argsIn);
        }
      },
      2
    );
  } catch (error) {
    logger.error("Failed to override Date.setSeconds:", error);
  }

  // ── setDate(d) ───────────────────────────────────────────────────────
  try {
    installOverride(proto, "setDate", function (            d         )         {
      // eslint-disable-next-line prefer-rest-params
      const argsIn = arguments;
      try {
        if (!__state.spoofingEnabled || !__state.timezoneData) {
          return passthrough(originals.setDate, this, argsIn);
        }
        const epoch = this.getTime();
        if (isNaN(epoch)) return NaN;
        const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
        if (!parts) {
          return passthrough(originals.setDate, this, argsIn);
        }
        const newDay = toSetterNumber(d);
        const newEpoch = composeUtcFromSpoofedLocal(
          parts.year,
          parts.month - 1,
          newDay,
          parts.hour,
          parts.minute,
          parts.second,
          originals.getMilliseconds.call(this),
          __state.timezoneData.identifier,
          __state.timezoneData.offset
        );
        originals.setTime.call(this, newEpoch);
        return newEpoch;
      } catch (error) {
        logger.error("Error in setDate override:", error);
        return passthrough(originals.setDate, this, argsIn);
      }
    });
  } catch (error) {
    logger.error("Failed to override Date.setDate:", error);
  }

  // ── setMonth(m, d?) ──────────────────────────────────────────────────
  try {
    installOverride(
      proto,
      "setMonth",
      function (            m         , d         )         {
        // eslint-disable-next-line prefer-rest-params
        const argsIn = arguments;
        try {
          if (!__state.spoofingEnabled || !__state.timezoneData) {
            return passthrough(originals.setMonth, this, argsIn);
          }
          const epoch = this.getTime();
          if (isNaN(epoch)) return NaN;
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (!parts) {
            return passthrough(originals.setMonth, this, argsIn);
          }
          const newMonth = toSetterNumber(m);
          const newDay = argsIn.length >= 2 ? toSetterNumber(d) : parts.day;
          const newEpoch = composeUtcFromSpoofedLocal(
            parts.year,
            newMonth,
            newDay,
            parts.hour,
            parts.minute,
            parts.second,
            originals.getMilliseconds.call(this),
            __state.timezoneData.identifier,
            __state.timezoneData.offset
          );
          originals.setTime.call(this, newEpoch);
          return newEpoch;
        } catch (error) {
          logger.error("Error in setMonth override:", error);
          return passthrough(originals.setMonth, this, argsIn);
        }
      },
      2
    );
  } catch (error) {
    logger.error("Failed to override Date.setMonth:", error);
  }

  // ── setFullYear(y, m?, d?) ───────────────────────────────────────────
  try {
    installOverride(
      proto,
      "setFullYear",
      function (            y         , m         , d         )         {
        // eslint-disable-next-line prefer-rest-params
        const argsIn = arguments;
        try {
          if (!__state.spoofingEnabled || !__state.timezoneData) {
            return passthrough(originals.setFullYear, this, argsIn);
          }
          const epoch = this.getTime();
          // Spec quirk: setFullYear on a NaN date starts from epoch 0
          // (1970-01-01T00:00:00Z in UTC). Match that.
          const parts = isNaN(epoch)
            ? resolvePartsForDate(new OriginalDate(0), __state.timezoneData.identifier)
            : resolvePartsForDate(this, __state.timezoneData.identifier);
          if (!parts) {
            return passthrough(originals.setFullYear, this, argsIn);
          }
          const ms = isNaN(epoch) ? 0 : originals.getMilliseconds.call(this);
          const newYear = toSetterNumber(y);
          const newMonth = argsIn.length >= 2 ? toSetterNumber(m) : parts.month - 1;
          const newDay = argsIn.length >= 3 ? toSetterNumber(d) : parts.day;
          const newEpoch = composeUtcFromSpoofedLocal(
            newYear,
            newMonth,
            newDay,
            parts.hour,
            parts.minute,
            parts.second,
            ms,
            __state.timezoneData.identifier,
            __state.timezoneData.offset
          );
          originals.setTime.call(this, newEpoch);
          return newEpoch;
        } catch (error) {
          logger.error("Error in setFullYear override:", error);
          return passthrough(originals.setFullYear, this, argsIn);
        }
      },
      3
    );
  } catch (error) {
    logger.error("Failed to override Date.setFullYear:", error);
  }
}

/**
 * Install Date setter overrides on the top-level `Date.prototype`.
 *
 * Convenience wrapper for the top-level realm — uses the originals
 * captured at module load in `state.ts`. Must run after
 * `installDateGetterOverrides()` so multi-argument setters that
 * preserve omitted components read through spoofed getters.
 */
function installDateSetterOverrides()       {
  installDateSetterOverridesOn(Date.prototype, {
    setHours: originalSetHours,
    setMinutes: originalSetMinutes,
    setSeconds: originalSetSeconds,
    setDate: originalSetDate,
    setMonth: originalSetMonth,
    setFullYear: originalSetFullYear,
    setTime: originalSetTime,
    getMilliseconds: originalGetMilliseconds,
  });
}


Object.defineProperty(exports,"installDateSetterOverridesOn",{enumerable:true,get:()=>installDateSetterOverridesOn});
Object.defineProperty(exports,"installDateSetterOverrides",{enumerable:true,get:()=>installDateSetterOverrides});
},
"src/content/injected/date-formatting.ts":function(exports,require){
"use strict";
const {componentsViaShortOffset,originalToString,originalToTimeString,originalToDateString,originalToLocaleString,originalToLocaleDateString,originalToLocaleTimeString}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {installOverride}=require("src/content/injected/function-masking.ts");
const {resolveEffectiveLocales}=require("src/content/injected/locale-overrides.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");
const {resolvePartsForDate,formatGMTOffset,getLongTimezoneName,deriveOffsetFromParts,getLocalDateViaOffset,getIntlBasedOffset}=require("src/content/injected/timezone-helpers.ts");

/**
 * Date formatting overrides.
 *
 * Overrides `toString`, `toDateString`, `toTimeString`, `toLocaleString`,
 * `toLocaleDateString`, and `toLocaleTimeString` on `Date.prototype` to
 * format dates using the spoofed timezone when protection is enabled.
 *
 * Exposes two entry points:
 *   - `installDateFormattingOverrides()` — installs on the top-level
 *     `Date.prototype` using the originals captured in `state.ts`.
 *   - `installDateFormattingOverridesOn(proto, originals)` — installs on
 *     an arbitrary `Date.prototype` using a caller-supplied originals
 *     bag. The iframe patcher invokes this against each same-origin
 *     iframe's Date.prototype.
 *
 * `componentsViaShortOffset` (from `state.ts`) picks how local time is
 * derived: an epoch shift by the Intl shortOffset value on V8 and
 * JavaScriptCore, `formatToParts` on SpiderMonkey. Both give the same
 * whole-second wall clock.
 */






const logger = createLogger("INJ");

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Zero-pad a number to 2 digits. */
function pad2(n        )         {
  return String(n).padStart(2, "0");
}

/**
 * Bag of original `Date.prototype` formatter references for a single
 * realm. Same rationale as the getter/setter originals bags: fall-throughs
 * stay inside whichever realm triggered them.
 */
                                          
                                   
                                       
                                       
                   
               
                                
                                        
              
                       
               
                                
                                        
              
                       
               
                                
                                        
              
 

/**
 * Install Date formatting overrides on the supplied `Date.prototype`.
 *
 * Shared by `installDateFormattingOverrides()` (top level) and the
 * iframe patcher (per iframe realm).
 */
function installDateFormattingOverridesOn(
  proto        ,
  originals                         
)       {
  // Override toDateString
  try {
    installOverride(proto, "toDateString", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            // V8/JavaScriptCore: use shortOffset-derived local date (matches native getter path)
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const weekday = SHORT_DAYS[local.getUTCDay()];
            const month = SHORT_MONTHS[local.getUTCMonth()];
            const day = pad2(local.getUTCDate());
            const year = local.getUTCFullYear();
            const result = `${weekday} ${month} ${day} ${year}`;
            logger.trace("toDateString: spoofed", this.getTime(), true, result);
            return result;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            const weekday = parts.weekday;
            const month = SHORT_MONTHS[parts.month - 1];
            const day = pad2(parts.day);
            const year = parts.year;
            const result = `${weekday} ${month} ${day} ${year}`;
            logger.trace("toDateString: spoofed", this.getTime(), false, result);
            return result;
          }
        }
        logger.debug("toDateString: fallback", "spoofing disabled");
        return originals.toDateString.call(this);
      } catch (error) {
        logger.error("Error in toDateString override:", error);
        logger.debug("toDateString: fallback", "error");
        return originals.toDateString.call(this);
      }
    });
  } catch (error) {
    logger.error("Failed to override Date.toDateString:", error);
  }

  // Override toString
  try {
    installOverride(proto, "toString", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const offsetMinutes = getIntlBasedOffset(
              this,
              __state.timezoneData.identifier,
              __state.timezoneData.offset
            );
            const weekday = SHORT_DAYS[local.getUTCDay()];
            const month = SHORT_MONTHS[local.getUTCMonth()];
            const day = pad2(local.getUTCDate());
            const year = local.getUTCFullYear();
            const hours = pad2(local.getUTCHours());
            const minutes = pad2(local.getUTCMinutes());
            const seconds = pad2(local.getUTCSeconds());
            const gmtOffset = formatGMTOffset(offsetMinutes);
            const longName = getLongTimezoneName(this, __state.timezoneData.identifier);
            const result = `${weekday} ${month} ${day} ${year} ${hours}:${minutes}:${seconds} ${gmtOffset} (${longName})`;
            logger.trace("toString: spoofed", this.getTime(), true, offsetMinutes, result);
            return result;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            const offsetMinutes = deriveOffsetFromParts(this, __state.timezoneData.identifier);
            const weekday = parts.weekday;
            const month = SHORT_MONTHS[parts.month - 1];
            const day = pad2(parts.day);
            const year = parts.year;
            const hours = pad2(parts.hour);
            const minutes = pad2(parts.minute);
            const seconds = pad2(parts.second);
            const gmtOffset = formatGMTOffset(offsetMinutes ?? 0);
            const longName = getLongTimezoneName(this, __state.timezoneData.identifier);
            const result = `${weekday} ${month} ${day} ${year} ${hours}:${minutes}:${seconds} ${gmtOffset} (${longName})`;
            logger.trace("toString: spoofed", this.getTime(), false, offsetMinutes ?? 0, result);
            return result;
          }
        }
        logger.debug("toString: fallback", "spoofing disabled");
        return originals.toString.call(this);
      } catch (error) {
        logger.error("Error in toString override:", error);
        logger.debug("toString: fallback", "error");
        return originals.toString.call(this);
      }
    });
  } catch (error) {
    logger.error("Failed to override Date.toString:", error);
  }

  // Override toTimeString
  try {
    installOverride(proto, "toTimeString", function (          )         {
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          if (componentsViaShortOffset) {
            const local = getLocalDateViaOffset(this, __state.timezoneData.identifier, __state.timezoneData.offset);
            const offsetMinutes = getIntlBasedOffset(
              this,
              __state.timezoneData.identifier,
              __state.timezoneData.offset
            );
            const hours = pad2(local.getUTCHours());
            const minutes = pad2(local.getUTCMinutes());
            const seconds = pad2(local.getUTCSeconds());
            const gmtOffset = formatGMTOffset(offsetMinutes);
            const longName = getLongTimezoneName(this, __state.timezoneData.identifier);
            const result = `${hours}:${minutes}:${seconds} ${gmtOffset} (${longName})`;
            logger.trace("toTimeString: spoofed", this.getTime(), true, offsetMinutes, result);
            return result;
          }
          const parts = resolvePartsForDate(this, __state.timezoneData.identifier);
          if (parts) {
            const offsetMinutes = deriveOffsetFromParts(this, __state.timezoneData.identifier);
            const hours = pad2(parts.hour);
            const minutes = pad2(parts.minute);
            const seconds = pad2(parts.second);
            const gmtOffset = formatGMTOffset(offsetMinutes ?? 0);
            const longName = getLongTimezoneName(this, __state.timezoneData.identifier);
            const result = `${hours}:${minutes}:${seconds} ${gmtOffset} (${longName})`;
            logger.trace(
              "toTimeString: spoofed",
              this.getTime(),
              false,
              offsetMinutes ?? 0,
              result
            );
            return result;
          }
        }
        logger.debug("toTimeString: fallback", "spoofing disabled");
        return originals.toTimeString.call(this);
      } catch (error) {
        logger.error("Error in toTimeString override:", error);
        logger.debug("toTimeString: fallback", "error");
        return originals.toTimeString.call(this);
      }
    });
  } catch (error) {
    logger.error("Failed to override Date.toTimeString:", error);
  }

  // Override toLocaleString
  try {
    installOverride(
      proto,
      "toLocaleString",
      function (
                   
        locales                    ,
        options                             
      )         {
        // Locale injection lives in this SAME wrapper (not a second one in
        // locale-overrides.ts) so the locale and timezone axes are resolved
        // together and cannot disagree. Note this must apply on the
        // no-timezone path too: locale spoofing is independent of timezone
        // spoofing, so a user with a locale but no spoofed zone still needs it.
        const effectiveLocales = resolveEffectiveLocales(locales);
        try {
          if (__state.spoofingEnabled && __state.timezoneData) {
            const hasExplicitTimezone = options?.timeZone != null;
            if (!hasExplicitTimezone) {
              const opts                             = {
                ...options,
                timeZone: __state.timezoneData.identifier,
              };
              return originals.toLocaleString.call(this, effectiveLocales          , opts);
            }
            return originals.toLocaleString.call(this, effectiveLocales, options);
          }
          logger.debug("toLocaleString: fallback", "spoofing disabled");
          return originals.toLocaleString.call(this, effectiveLocales          , options);
        } catch (error) {
          logger.error("Error in toLocaleString override:", error);
          logger.debug("toLocaleString: fallback", "error");
          return originals.toLocaleString.call(this, locales          , options);
        }
      }
    );
  } catch (error) {
    logger.error("Failed to override Date.toLocaleString:", error);
  }

  // Override toLocaleDateString
  try {
    installOverride(
      proto,
      "toLocaleDateString",
      function (
                   
        locales                    ,
        options                             
      )         {
        // Locale injection lives in this SAME wrapper (not a second one in
        // locale-overrides.ts) so the locale and timezone axes are resolved
        // together and cannot disagree. Note this must apply on the
        // no-timezone path too: locale spoofing is independent of timezone
        // spoofing, so a user with a locale but no spoofed zone still needs it.
        const effectiveLocales = resolveEffectiveLocales(locales);
        try {
          if (__state.spoofingEnabled && __state.timezoneData) {
            const hasExplicitTimezone = options?.timeZone != null;
            if (!hasExplicitTimezone) {
              const opts                             = {
                ...options,
                timeZone: __state.timezoneData.identifier,
              };
              return originals.toLocaleDateString.call(this, effectiveLocales          , opts);
            }
            return originals.toLocaleDateString.call(this, effectiveLocales, options);
          }
          logger.debug("toLocaleDateString: fallback", "spoofing disabled");
          return originals.toLocaleDateString.call(this, effectiveLocales          , options);
        } catch (error) {
          logger.error("Error in toLocaleDateString override:", error);
          logger.debug("toLocaleDateString: fallback", "error");
          return originals.toLocaleDateString.call(this, locales          , options);
        }
      }
    );
  } catch (error) {
    logger.error("Failed to override Date.toLocaleDateString:", error);
  }

  // Override toLocaleTimeString
  try {
    installOverride(
      proto,
      "toLocaleTimeString",
      function (
                   
        locales                    ,
        options                             
      )         {
        // Locale injection lives in this SAME wrapper (not a second one in
        // locale-overrides.ts) so the locale and timezone axes are resolved
        // together and cannot disagree. Note this must apply on the
        // no-timezone path too: locale spoofing is independent of timezone
        // spoofing, so a user with a locale but no spoofed zone still needs it.
        const effectiveLocales = resolveEffectiveLocales(locales);
        try {
          if (__state.spoofingEnabled && __state.timezoneData) {
            const hasExplicitTimezone = options?.timeZone != null;
            if (!hasExplicitTimezone) {
              const opts                             = {
                ...options,
                timeZone: __state.timezoneData.identifier,
              };
              return originals.toLocaleTimeString.call(this, effectiveLocales          , opts);
            }
            return originals.toLocaleTimeString.call(this, effectiveLocales, options);
          }
          logger.debug("toLocaleTimeString: fallback", "spoofing disabled");
          return originals.toLocaleTimeString.call(this, effectiveLocales          , options);
        } catch (error) {
          logger.error("Error in toLocaleTimeString override:", error);
          logger.debug("toLocaleTimeString: fallback", "error");
          return originals.toLocaleTimeString.call(this, locales          , options);
        }
      }
    );
  } catch (error) {
    logger.error("Failed to override Date.toLocaleTimeString:", error);
  }
}

/**
 * Install Date formatting overrides on the top-level `Date.prototype`.
 *
 * Convenience wrapper for the top-level realm — uses the originals
 * captured at module load in `state.ts`.
 */
function installDateFormattingOverrides()       {
  installDateFormattingOverridesOn(Date.prototype, {
    toString: originalToString,
    toDateString: originalToDateString,
    toTimeString: originalToTimeString,
    toLocaleString: originalToLocaleString,
    toLocaleDateString: originalToLocaleDateString,
    toLocaleTimeString: originalToLocaleTimeString,
  });
}


Object.defineProperty(exports,"installDateFormattingOverridesOn",{enumerable:true,get:()=>installDateFormattingOverridesOn});
Object.defineProperty(exports,"installDateFormattingOverrides",{enumerable:true,get:()=>installDateFormattingOverrides});
},
"src/content/injected/timezone-overrides.ts":function(exports,require){
"use strict";
const {explicitTimezoneInstances,originalGetTimezoneOffset,nativeFractionalOffset}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {registerOverride,disguiseAsNative,installOverride,mirrorConstructorShape,stripExtensionFramesFromStack}=require("src/content/injected/function-masking.ts");
const {deriveOffsetFromParts,getIntlBasedOffset}=require("src/content/injected/timezone-helpers.ts");
const {resolveEffectiveLocales,noteInjectedLocale,applyReportedLocale}=require("src/content/injected/locale-overrides.ts");
const {seedFromBootstrap}=require("src/content/injected/bootstrap.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Timezone overrides.
 *
 * Overrides `Date.prototype.getTimezoneOffset` and `Intl.DateTimeFormat`
 * constructor + `resolvedOptions` to return the spoofed timezone when
 * protection is enabled.
 *
 * Exposes the getTimezoneOffset installer in two flavors:
 *   - `installTimezoneOverrides()` — installs everything on the top-level
 *     realm.
 *   - `installGetTimezoneOffsetOverrideOn(proto, original, fractional?)` —
 *     installs just the getTimezoneOffset override on an arbitrary
 *     Date.prototype.
 *   - `installDateTimeFormatOverridesOn(intl, opts)` — installs the
 *     Intl.DateTimeFormat constructor + resolvedOptions overrides on an
 *     arbitrary `Intl` object.
 *
 * The iframe patcher calls both realm-parameterized installers against
 * each same-origin iframe realm, so the top-level and iframe realms
 * share one implementation and cannot drift apart.
 */







const logger = createLogger("INJ");

/**
 * Native `getTimezoneOffset` returns +0 for a zero offset (UTC, London in
 * winter). Negating a zero offset gives -0, which `Object.is` tells apart and
 * which the worker payload doesn't return, so normalize it.
 */
function zeroAsPositive(minutes        )         {
  return minutes === 0 ? 0 : minutes;
}

/**
 * Install the `getTimezoneOffset` override on the supplied Date.prototype.
 *
 * `originalGetTimezoneOffset` is passed in rather than closed over so the
 * iframe patcher can supply the iframe's own native method for the
 * fallback path, keeping each realm self-contained.
 *
 * `fractional` says whether to keep the seconds of a pre-standard-time
 * offset the way this engine's native method does. It defaults to the
 * decision `state.ts` probed at load; same-origin iframes share it (same
 * engine). Tests pass it explicitly to exercise both behaviors.
 */
function installGetTimezoneOffsetOverrideOn(
  proto        ,
  originalGetTzOffset                        ,
  fractional          = nativeFractionalOffset
)       {
  try {
    installOverride(proto, "getTimezoneOffset", function (          )         {
      // Close the document_start race for synchronous reads: if the early
      // bootstrap global is present (Firefox) and settings haven't arrived
      // yet, apply it before answering. No-op once seeded / settings received.
      seedFromBootstrap();
      try {
        if (__state.spoofingEnabled && __state.timezoneData) {
          const epoch = this.getTime();
          if (isNaN(epoch)) return originalGetTzOffset.call(this);

          if (!fractional) {
            // V8 before Chrome 156 and JavaScriptCore truncate sub-minute LMT
            // offsets toward zero natively. deriveOffsetFromParts uses
            // formatToParts (whole-second precision), the same wall clock the
            // component getters read; truncating it gives the native value.
            const offsetMinutes = deriveOffsetFromParts(this, __state.timezoneData.identifier);
            if (offsetMinutes !== undefined) {
              const result = zeroAsPositive(Math.trunc(-offsetMinutes));
              logger.trace(
                "getTimezoneOffset (truncated): epoch",
                epoch,
                "rawOffset",
                offsetMinutes,
                "result",
                result
              );
              return result;
            }
          } else {
            // SpiderMonkey and V8 from Chrome 156 keep the fraction natively.
            // getIntlBasedOffset reads the shortOffset string directly (e.g.
            // "GMT-9:59:36") and parses it to the full fractional value, matching
            // what offsetNanoseconds, timeZoneName and the getters see.
            const offsetMinutes = getIntlBasedOffset(
              this,
              __state.timezoneData.identifier,
              __state.timezoneData.offset
            );
            const result = zeroAsPositive(-offsetMinutes);
            logger.trace(
              "getTimezoneOffset (fractional): epoch",
              epoch,
              "rawOffset",
              offsetMinutes,
              "result",
              result
            );
            return result;
          }

          logger.warn("getTimezoneOffset: offset resolution failed, epoch", epoch);
        }
        return originalGetTzOffset.call(this);
      } catch (error) {
        logger.error("Error in getTimezoneOffset override:", error);
        return originalGetTzOffset.call(this);
      }
    });
  } catch (error) {
    logger.error("Failed to override getTimezoneOffset:", error);
  }
}

/**
 * Install timezone-related overrides on the top-level realm:
 * - `Date.prototype.getTimezoneOffset`
 * - `Intl.DateTimeFormat` constructor
 * - `Intl.DateTimeFormat.prototype.resolvedOptions`
 */
/**
 * Install the `Intl.DateTimeFormat` constructor + `resolvedOptions`
 * overrides on the supplied `Intl` object.
 *
 * Realm-parameterized so the top-level realm and every same-origin
 * iframe realm share ONE implementation. The spoof logic, explicit-
 * timezone tracking, and — critically — the error-path stack scrub can
 * no longer drift between realms (which is exactly how the iframe realm
 * previously leaked the extension id on invalid `timeZone`).
 *
 * The native constructor is read from `intl` at install time (before the
 * swap), so each realm captures and falls back to its own native
 * reference.
 *
 * `opts.seed` is an optional per-call hook run at the top of the
 * constructor. The top-level realm passes `seedFromBootstrap` to close
 * the document_start race for the first synchronous
 * `Intl.DateTimeFormat().resolvedOptions().timeZone` read. Iframe realms
 * are patched after bootstrap has already run, so they omit it — keeping
 * this a behavior-preserving extraction of the existing per-realm code.
 */
function installDateTimeFormatOverridesOn(
  intl             ,
  opts                        
)       {
  const seed = opts?.seed;
  // Native constructor for this realm — still native at install time,
  // since this function is what performs the swap.
  const NativeDateTimeFormat = intl.DateTimeFormat;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the resolvedOptions override
  const nativeResolvedOptions = NativeDateTimeFormat.prototype.resolvedOptions;

  // Override Intl.DateTimeFormat constructor to inject timezone
  try {
    const DateTimeFormatOverride = function (
                                       
      locales                    ,
      options                             
    )                      {
      // Close the document_start race for the most common aggressive probe:
      // `Intl.DateTimeFormat().resolvedOptions().timeZone` read in the page's
      // first script. Seed from the early bootstrap global if present.
      seed?.();

      // Honor new.target so `class X extends Intl.DateTimeFormat {}` and
      // `Reflect.construct` preserve the subclass prototype (native fidelity).
      // For the ordinary `new Intl.DateTimeFormat()` case new.target is this
      // override, whose prototype IS NativeDateTimeFormat.prototype; when called
      // without `new` (Intl.DateTimeFormat() as a function still returns an
      // instance) we fall back to the native constructor as the target.
      const newTarget = (new.target ?? NativeDateTimeFormat)                    
                       
                 ;
      // Locale injection rides in this SAME wrapper rather than in a second one
      // layered by locale-overrides.ts. DateTimeFormat is the one surface where
      // both spoofed axes meet, and resolving them together is what guarantees
      // `resolvedOptions()` reports a coherent {locale, timeZone} pair — and that
      // everything ICU derives from the locale (hourCycle, calendar,
      // numberingSystem, month names) matches the tag we claim. Explicit caller
      // locales always win, exactly like an explicit timeZone.
      const effectiveLocales = resolveEffectiveLocales(locales);
      const build = (opts                                        )                      => {
        const instance = Reflect.construct(
          NativeDateTimeFormat                                              ,
          [effectiveLocales, opts],
          newTarget
        )                       ;
        // Track the injected tag so `resolvedOptions().locale` reports it
        // verbatim, matching how the other eight Intl constructors now answer.
        // DateTimeFormat truncates for far fewer tags than Collator/PluralRules
        // do, but it does truncate for some (e.g. `ak-GH` -> `ak`), and the whole
        // point is that all nine agree. `buildUnspoofed` deliberately skips this.
        noteInjectedLocale(instance, locales);
        return instance;
      };
      // Error-path twin of `build` that uses the caller's ORIGINAL locales. If a
      // construction fails we must reproduce exactly what the page would have
      // got with no extension present, and that means backing out the injected
      // locale as well as the injected timeZone — otherwise a bad injected tag
      // would make the recovery attempt fail too.
      const buildUnspoofed = (opts                                        )                      =>
        Reflect.construct(
          NativeDateTimeFormat                                              ,
          [locales, opts],
          newTarget
        )                       ;

      try {
        const hasExplicitTimezone = options?.timeZone != null;
        // Treat explicit timezone matching the spoofed timezone as non-explicit
        // so that resolvedOptions() returns the spoofed identifier consistently
        // for both the no-timezone and explicit-spoofed-timezone paths.
        const matchesSpoofedTz =
          hasExplicitTimezone &&
          __state.spoofingEnabled &&
          __state.timezoneData &&
          options.timeZone .toLowerCase() === __state.timezoneData.identifier.toLowerCase();

        if (__state.spoofingEnabled && __state.timezoneData && (!hasExplicitTimezone || matchesSpoofedTz)) {
          // Inject spoofed timezone when caller did NOT provide an explicit one,
          // or when the explicit timezone matches the spoofed timezone
          logger.debug(
            "Intl.DateTimeFormat: injecting timezone, original",
            options?.timeZone ?? "(none)",
            "injected",
            __state.timezoneData.identifier
          );
          // Do NOT add to explicitTimezoneInstances — treat as default-timezone instance
          return build({ ...options, timeZone: __state.timezoneData.identifier });
        }

        const instance = build(options);
        if (hasExplicitTimezone) {
          explicitTimezoneInstances.add(instance);
        }
        return instance;
      } catch (error) {
        logger.error("Error in DateTimeFormat constructor override:", error);
        // Fall back to the caller's original arguments — both options AND
        // locales, so nothing we injected can affect the recovery. If those are
        // themselves invalid (e.g. a bad `timeZone`/locale from the page), the
        // native constructor throws a RangeError — correct behaviour, but the
        // error's stack would carry our injected frame. Scrub it so the genuine
        // native error can't be used to read the extension id, then rethrow.
        try {
          return buildUnspoofed(options);
        } catch (err) {
          stripExtensionFramesFromStack(err);
          throw err;
        }
      }
    }                                         ;

    registerOverride(DateTimeFormatOverride, "DateTimeFormat");
    disguiseAsNative(DateTimeFormatOverride, "DateTimeFormat", 0);
    // The native prototype, `supportedLocalesOf` with its native (non-enumerable)
    // descriptor, the native [[Prototype]], and
    // `Intl.DateTimeFormat.prototype.constructor === Intl.DateTimeFormat`.
    mirrorConstructorShape(DateTimeFormatOverride, NativeDateTimeFormat);
    intl.DateTimeFormat = DateTimeFormatOverride;
  } catch (error) {
    logger.error("Failed to override Intl.DateTimeFormat constructor:", error);
  }

  // Override Intl.DateTimeFormat.prototype.resolvedOptions()
  // Scoped: only inject the spoofed timezone for instances that were NOT created
  // with an explicit timeZone option. This prevents self-interference where
  // getIntlBasedOffset / getLongTimezoneName (which use the native constructor
  // with explicit timeZone) would get corrupted by the spoofed timezone.
  try {
    installOverride(
      intl.DateTimeFormat.prototype,
      "resolvedOptions",
      function (                         )                                     {
        try {
          const options = nativeResolvedOptions.call(this);
          // For non-explicit instances the constructor already injected the
          // spoofed timezone, so the native resolvedOptions already returns
          // the engine-normalized identifier (e.g. "Asia/Calcutta" for
          // "Asia/Kolkata"). No need to overwrite — just return as-is.
          //
          // `locale` is the exception and DOES need replaying: an explicitly
          // requested tag goes through BestAvailableLocale, which truncates
          // subtags the default-locale path would have kept. See
          // `injectedLocaleTags` in locale-overrides.ts.
          return applyReportedLocale(this, options);
        } catch (error) {
          logger.error("Error in resolvedOptions override:", error);
          return nativeResolvedOptions.call(this);
        }
      }
    );
  } catch (error) {
    logger.error("Failed to override Intl.DateTimeFormat.resolvedOptions:", error);
  }
}

function installTimezoneOverrides()       {
  installGetTimezoneOffsetOverrideOn(Date.prototype, originalGetTimezoneOffset);
  // Top-level realm passes the bootstrap seed hook to close the
  // document_start race; the iframe patcher calls the same installer
  // without it.
  installDateTimeFormatOverridesOn(Intl, { seed: seedFromBootstrap });
}


Object.defineProperty(exports,"installGetTimezoneOffsetOverrideOn",{enumerable:true,get:()=>installGetTimezoneOffsetOverrideOn});
Object.defineProperty(exports,"installDateTimeFormatOverridesOn",{enumerable:true,get:()=>installDateTimeFormatOverridesOn});
Object.defineProperty(exports,"installTimezoneOverrides",{enumerable:true,get:()=>installTimezoneOverrides});
},
"src/content/injected/temporal.ts":function(exports,require){
"use strict";
const __state=require("src/content/injected/state.ts");
const {installOverride,installScrubbedAccessor}=require("src/content/injected/function-masking.ts");
const {seedFromBootstrap}=require("src/content/injected/bootstrap.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Temporal API overrides.
 *
 * Feature-detects the Temporal API and overrides `Temporal.Now` methods
 * to return the spoofed timezone when enabled. No-ops gracefully if
 * Temporal is unavailable.
 *
 * Exposes two entry points:
 *   - `installTemporalOverrides()` — installs on the top-level realm,
 *     closing the document_start race via the bootstrap seed hook.
 *   - `installTemporalOverridesOn(temporalNs, opts)` — realm-parameterized
 *     installer. The iframe patcher calls this against each same-origin
 *     iframe realm, so the top-level and iframe realms share ONE
 *     implementation and cannot drift apart.
 */





const logger = createLogger("INJ");

/**
 * Install `Temporal.Now` + `Temporal.ZonedDateTime` overrides on the
 * supplied Temporal namespace.
 *
 * `Now.timeZoneId()` returns the spoofed identifier; every
 * `plain*ISO` / `zonedDateTimeISO` method substitutes the spoofed zone
 * only when no explicit timezone argument was provided. The
 * `ZonedDateTime.prototype` offset getters are passthroughs kept for
 * function masking (toString returns `[native code]`) and wrapped so a
 * foreign-`this` brand-check throw has our injected frames scrubbed.
 *
 * `opts.seed` is an optional per-call hook run at the top of each `Now`
 * method — the top-level realm passes `seedFromBootstrap` to close the
 * document_start race; iframe realms are patched after bootstrap so they
 * omit it (behavior-preserving for that aspect).
 */
function installTemporalOverridesOn(
  temporalNs                              ,
  opts                        
)       {
  const seed = opts?.seed;

  try {
    // Temporal is feature-detected at runtime; cast through unknown to satisfy
    // strict type-checking since the eslint TS parser cannot resolve the ambient
    // Temporal declarations inside this IIFE.

    const TemporalNow              = temporalNs.Now;

    const originalTimeZoneId = TemporalNow.timeZoneId.bind(TemporalNow);
    const originalPlainDateTimeISO = TemporalNow.plainDateTimeISO.bind(TemporalNow);
    const originalPlainDateISO = TemporalNow.plainDateISO.bind(TemporalNow);
    const originalPlainTimeISO = TemporalNow.plainTimeISO.bind(TemporalNow);
    const originalZonedDateTimeISO = TemporalNow.zonedDateTimeISO.bind(TemporalNow);

    const temporalNowObj = TemporalNow                     ;

    installOverride(temporalNowObj, "timeZoneId", function ()         {
      seed?.();
      if (__state.spoofingEnabled && __state.timezoneData) {
        logger.debug("Temporal.Now.timeZoneId: returning spoofed", __state.timezoneData.identifier);
        return __state.timezoneData.identifier;
      }
      return originalTimeZoneId();
    });

    installOverride(
      temporalNowObj,
      "plainDateTimeISO",
      function (tzLike         )                        {
        seed?.();
        if (__state.spoofingEnabled && __state.timezoneData && tzLike === undefined) {
          logger.debug("Temporal.Now.plainDateTimeISO: using spoofed tz", __state.timezoneData.identifier);
          return originalPlainDateTimeISO(__state.timezoneData.identifier);
        }
        return originalPlainDateTimeISO(tzLike);
      }
    );

    installOverride(temporalNowObj, "plainDateISO", function (tzLike         )                    {
      seed?.();
      if (__state.spoofingEnabled && __state.timezoneData && tzLike === undefined) {
        logger.debug("Temporal.Now.plainDateISO: using spoofed tz", __state.timezoneData.identifier);
        return originalPlainDateISO(__state.timezoneData.identifier);
      }
      return originalPlainDateISO(tzLike);
    });

    installOverride(temporalNowObj, "plainTimeISO", function (tzLike         )                    {
      seed?.();
      if (__state.spoofingEnabled && __state.timezoneData && tzLike === undefined) {
        logger.debug("Temporal.Now.plainTimeISO: using spoofed tz", __state.timezoneData.identifier);
        return originalPlainTimeISO(__state.timezoneData.identifier);
      }
      return originalPlainTimeISO(tzLike);
    });

    installOverride(
      temporalNowObj,
      "zonedDateTimeISO",
      function (tzLike         )                        {
        seed?.();
        if (__state.spoofingEnabled && __state.timezoneData && tzLike === undefined) {
          logger.debug("Temporal.Now.zonedDateTimeISO: using spoofed tz", __state.timezoneData.identifier);
          return originalZonedDateTimeISO(__state.timezoneData.identifier);
        }
        return originalZonedDateTimeISO(tzLike);
      }
    );

    // ── Temporal.ZonedDateTime.prototype getter overrides ──────────────
    // Previously quantized sub-minute offsets to whole minutes. Now that
    // getTimezoneOffset returns exact fractional values (matching native),
    // we pass through the native nanosecond values untouched. The overrides
    // are kept only for function masking (toString returns [native code]).

    const ZDTProto = temporalNs.ZonedDateTime.prototype;

    const origOffsetNsDesc = Object.getOwnPropertyDescriptor(ZDTProto, "offsetNanoseconds");
    const origOffsetDesc = Object.getOwnPropertyDescriptor(ZDTProto, "offset");

    // These getters are passthroughs kept only for function masking (offset
    // values are already native-correct). `installScrubbedAccessor` wraps them
    // so a foreign-`this` brand-check throw has our injected frames scrubbed.
    if (origOffsetNsDesc?.get) {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const origOffsetNsGetter = origOffsetNsDesc.get;
      installScrubbedAccessor(ZDTProto, "offsetNanoseconds", {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        get: function (         )         {
          return origOffsetNsGetter.call(this)          ;
        },
      });
    }

    if (origOffsetDesc?.get) {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const origOffsetGetter = origOffsetDesc.get;
      installScrubbedAccessor(ZDTProto, "offset", {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        get: function (         )         {
          return origOffsetGetter.call(this)          ;
        },
      });
    }
  } catch {
    // Temporal API override failed — originals remain in place
  }
}

/**
 * Install Temporal.Now overrides on the top-level realm if the Temporal
 * API is available. Called by index.ts during initialization.
 */
function installTemporalOverrides()       {
  if (typeof Temporal === "undefined") {
    return;
  }
  installTemporalOverridesOn(Temporal, {
    seed: seedFromBootstrap,
  });
}


Object.defineProperty(exports,"installTemporalOverridesOn",{enumerable:true,get:()=>installTemporalOverridesOn});
Object.defineProperty(exports,"installTemporalOverrides",{enumerable:true,get:()=>installTemporalOverrides});
},
"src/content/injected/document-overrides.ts":function(exports,require){
"use strict";
const {OriginalDate,OriginalDateTimeFormat,originalGetTimezoneOffset}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {installScrubbedAccessor}=require("src/content/injected/function-masking.ts");
const {seedFromBootstrap}=require("src/content/injected/bootstrap.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Document-level overrides for timezone-derived surfaces.
 *
 * `Document.prototype.lastModified` is a getter that returns a string
 * formatted as `"MM/DD/YYYY HH:MM:SS"` in the real system timezone —
 * it bypasses every `Date` / `Intl` / `Temporal` override because it
 * reads directly from the document metadata layer (HTTP Last-Modified
 * header, or the current time for blank / DOMParser-constructed
 * documents). TZP and similar detectors use this as a ground-truth
 * timezone source to detect spoofing: they compare the offset derived
 * from `lastModified` against `Date.prototype.toString()` etc., and
 * any disagreement flags the extension.
 *
 * We close the leak by overriding the getter to reformat the string
 * in the spoofed timezone. The value's underlying UTC epoch is
 * recovered by parsing the native string back through the REAL system
 * timezone (since that's how the browser produced it), then reformatted
 * using the SPOOFED timezone via `Intl.DateTimeFormat` — reusing the
 * same resolution path every other Date override uses for consistency.
 *
 * On Chromium the engine's zone can be emulated (Engine-level Spoofing's CDP
 * override, or one Chrome kept after the session ended) but this string isn't:
 * Chrome still formats it in the OS zone. Every Chromium realm compares the OS
 * offset it recovers from a blank document with the engine's own, whatever the
 * payload says, and parses with the OS offset where they differ (see
 * `emulatedOsOffset`). The getter follows the page's zone even where the
 * engine owns Date/Intl (`engineTimezoneData`), and where nothing is spoofed
 * it follows the engine's zone, as native Date does.
 *
 * Three call sites benefit from this automatically once the prototype
 * getter is patched:
 * - `document.lastModified` (the top-level document)
 * - `new DOMParser().parseFromString('', 'text/html').lastModified`
 * - `Document.parseHTMLUnsafe('').lastModified`
 * - `iframe.contentDocument.lastModified` (via the iframe realm's own
 *   `Document.prototype`, patched by `patchIframeWindow`)
 */





const logger = createLogger("INJ");

// Captured at module load (document_start, before any page script), for the
// blank document below.
const NativeDocument                              =
  typeof Document !== "undefined" ? Document : undefined;
const originalDateNow = Date.now;

/**
 * One blank document for the realm, created on first use. Chrome stamps a
 * document without a `Last-Modified` header with the current time on every
 * read, in the OS zone, so its native `lastModified` tells the realm the OS
 * offset without the page ever seeing the OS zone. Null if it can't be made.
 *
 * Made with `new Document()`, which parses nothing: every Chromium realm reads
 * it, and `DOMParser.parseFromString` is a Trusted Types sink, so on a page
 * that enforces Trusted Types it would throw and fire a CSP violation the page
 * can observe.
 */
let blankDocument                             ;
function getBlankDocument()                  {
  if (blankDocument !== undefined) return blankDocument;
  try {
    blankDocument = NativeDocument ? new NativeDocument() : null;
  } catch {
    blankDocument = null;
  }
  return blankDocument;
}

const LAST_MODIFIED_FORMAT = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/;

/**
 * The wall clock of a native `lastModified` string (`"MM/DD/YYYY HH:MM:SS"`),
 * read as if it were UTC, in ms. Null when the format doesn't match.
 */
function parseLastModifiedWallClock(str        )                {
  const m = LAST_MODIFIED_FORMAT.exec(str);
  if (!m) return null;
  const ms = OriginalDate.UTC(+m[3], +m[1] - 1, +m[2], +m[4], +m[5], +m[6]);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * The OS zone's offset now, in minutes east of UTC, from a blank document's
 * `lastModified` (`osNow`, "now" in the OS zone) and the epoch read right after
 * it. The string drops the milliseconds, so the result is rounded to a minute.
 */
function osOffsetMinutesEast(osNow        , nowMs        )                {
  const wall = parseLastModifiedWallClock(osNow);
  if (wall === null) return null;
  return Math.round((wall - nowMs) / 60000);
}

/** What {@link lastModifiedEpoch} needs from the realm; a seam for tests. */
                                      
     
                                                                            
                                                                         
                                                                         
                                                                       
     
                               
                                       
                
                                                           
                             
                                                                                 
                                             
                                                                               
                                             
 

/**
 * The OS zone's offset now, in minutes east, when the engine reports a
 * different one (its zone is emulated); null when it doesn't, can't, or the OS
 * offset can't be read. Decided by what the realm observes, not by the
 * payload, so an override Chrome kept after the session ended is seen too.
 */
function emulatedOsOffset(ctx                     )                {
  if (!ctx.engineCanBeEmulated) return null;
  const osNow = ctx.osNow();
  const osOffset = osNow === null ? null : osOffsetMinutesEast(osNow, ctx.nowMs);
  if (osOffset === null || osOffset === ctx.engineOffsetEastAt(ctx.nowMs)) return null;
  return osOffset;
}

/** {@link lastModifiedEpoch} with {@link emulatedOsOffset}'s answer already known. */
function epochFromNative(
  native        ,
  osOffset               ,
  parseLocal                                
)                {
  if (osOffset === null) return parseLocal(native);
  const wall = parseLastModifiedWallClock(native);
  return wall === null ? null : wall - osOffset * 60000;
}

/**
 * The instant a native `lastModified` string stands for.
 *
 * Chrome formats it in the OS zone, which the engine's emulated zone doesn't
 * change. So on Firefox and Safari, and wherever the engine isn't emulating a
 * different offset, it's parsed as engine-local time, with exact DST handling.
 * Where the engine is emulated, it's parsed with the OS offset the realm
 * recovers from a blank document. That offset is today's, so a `Last-Modified`
 * header from the other side of an OS DST change comes back off by the DST
 * delta (documented in `docs/API.md`).
 */
function lastModifiedEpoch(native        , ctx                     )                {
  return epochFromNative(native, emulatedOsOffset(ctx), ctx.parseLocal);
}

/**
 * Parse the native `lastModified` string (`"MM/DD/YYYY HH:MM:SS"`)
 * into a UTC epoch in milliseconds.
 *
 * The native string is in the real system local timezone, so we
 * build a Date in local time and read `.getTime()` to get the UTC
 * epoch. Returns `null` when the format doesn't match.
 */
function parseNativeLastModified(str        )                {
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/.exec(str);
  if (!match) return null;
  const month = Number.parseInt(match[1], 10) - 1;
  const day = Number.parseInt(match[2], 10);
  const year = Number.parseInt(match[3], 10);
  const hours = Number.parseInt(match[4], 10);
  const minutes = Number.parseInt(match[5], 10);
  const seconds = Number.parseInt(match[6], 10);
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    !Number.isFinite(seconds)
  ) {
    return null;
  }
  // `new Date(year, month, day, h, m, s)` interprets the arguments
  // in the REAL system local timezone, which is exactly what the
  // native `lastModified` emitted. `.getTime()` then returns UTC.
  const d = new OriginalDate(year, month, day, hours, minutes, seconds);
  const epoch = d.getTime();
  if (!Number.isFinite(epoch)) return null;
  return epoch;
}

/**
 * Reformat a UTC epoch into the `"MM/DD/YYYY HH:MM:SS"` string format
 * that `Document.prototype.lastModified` emits, but rendered in the
 * SPOOFED timezone. Uses `Intl.DateTimeFormat` via `formatToParts` so
 * we can assemble the exact format the native getter produces without
 * going through any of our overridden `Date.prototype` methods.
 */
function formatInSpoofedZone(epoch        , timezoneId        )         {
  const d = new OriginalDate(epoch);
  const fmt = new OriginalDateTimeFormat("en-US", {
    timeZone: timezoneId,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(d);
  const get = (type        )         => parts.find((p) => p.type === type)?.value ?? "00";
  // `en-US` with `hour12: false` can emit "24" for midnight on some
  // engines — normalize to "00" so the output format is stable.
  let hour = get("hour");
  if (hour === "24") hour = "00";
  return `${get("month")}/${get("day")}/${get("year")} ${hour}:${get("minute")}:${get("second")}`;
}

/**
 * Install the `Document.prototype.lastModified` override on the given
 * realm's `Document.prototype`. Exported so `iframe-patching.ts` can
 * call it for each patched iframe realm; the top-level `installDocumentOverrides`
 * calls it with the main window's Document prototype.
 */
function installLastModifiedOverride(documentProto        )       {
  const desc = Object.getOwnPropertyDescriptor(documentProto, "lastModified");
  if (!desc?.get) {
    logger.debug("[lastModified-install] getter not found on Document.prototype, skipping", {
      isTopLevel: documentProto === (typeof Document !== "undefined" ? Document.prototype : null),
    });
    return;
  }
  if (desc.configurable === false) {
    // Defensive: WebIDL spec says this is configurable, and all known
    // engines comply, but if a future engine locks it down we'd throw
    // at `Object.defineProperty` and crash the whole injection. Skip
    // the override and let the native value leak rather than breaking
    // every other override.
    logger.warn(
      "[lastModified-install] Document.prototype.lastModified is non-configurable, skipping override"
    );
    return;
  }
  // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the wrapper
  const originalGet = desc.get;

  // The getter body. A foreign `this` makes `originalGet.call(this)` throw a
  // native brand-check TypeError; `installScrubbedAccessor` wraps this (no
  // prototype / [[Construct]], and strips our injected frames from any thrown
  // error), so we don't repeat that plumbing here.
  function spoofedLastModified(              )         {
    // Close the document_start race for `document.lastModified` (and the
    // DOMParser / parseHTMLUnsafe / iframe variants that share this getter):
    // seed from the early bootstrap global if it hasn't been consumed yet.
    seedFromBootstrap();
    const native = originalGet.call(this)          ;
    // Where the engine owns Date/Intl (Engine-level Spoofing), `timezoneData`
    // is null but this getter still has to follow the page's zone.
    const zone = __state.spoofingEnabled ? (__state.timezoneData ?? __state.engineTimezoneData) : null;
    // With nothing spoofed, Firefox and Safari return the native string. On
    // Chromium native Date can still report an emulated zone (an override
    // Chrome kept after protection off or a Filters exclusion), so it's checked.
    if (!zone && !__CHROMIUM__) {
      logger.debug("[lastModified-get] spoofing disabled, returning native", {
        native,
        spoofingEnabled: __state.spoofingEnabled,
        hasTimezoneData: zone !== null,
      });
      return native;
    }
    try {
      let osNow                = null;
      let nowMs = 0;
      if (__CHROMIUM__) {
        // The blank document first, then the epoch, so the rounding in
        // osOffsetMinutesEast absorbs the gap.
        const blank = getBlankDocument();
        osNow = blank ? (originalGet.call(blank)          ) : null;
        nowMs = originalDateNow();
      }
      const engineOffsetEastAt = (ms        )         =>
        -originalGetTimezoneOffset.call(new OriginalDate(ms));
      const osOffset = emulatedOsOffset({
        engineCanBeEmulated: __CHROMIUM__,
        nowMs,
        osNow: () => osNow,
        engineOffsetEastAt,
        parseLocal: parseNativeLastModified,
      });
      if (!zone && osOffset === null) {
        // The engine reports the OS zone, so the native string agrees with Date.
        return native;
      }
      const epoch = epochFromNative(native, osOffset, parseNativeLastModified);
      if (epoch === null) {
        logger.debug("[lastModified-get] parse failed, returning native", { native });
        return native;
      }
      // Nothing spoofed: native Date reports the engine's emulated zone, so
      // print the engine's wall clock (its offset at that instant).
      const spoofed = zone
        ? formatInSpoofedZone(epoch, zone.identifier)
        : formatInSpoofedZone(epoch + engineOffsetEastAt(epoch) * 60000, "UTC");
      logger.debug("[lastModified-get] spoofed", {
        native,
        spoofed,
        zone: zone?.identifier ?? "engine",
      });
      return spoofed;
    } catch (err) {
      logger.warn("[lastModified-get] override failed, returning native value:", err);
      return native;
    }
  }

  installScrubbedAccessor(documentProto, "lastModified", { get: spoofedLastModified });

  logger.debug("[lastModified-install] override installed on Document.prototype", {
    isTopLevel: documentProto === (typeof Document !== "undefined" ? Document.prototype : null),
  });
}

/**
 * Install all Document-level overrides on the top-level realm. Called
 * by `src/content/injected/index.ts` during initialization.
 */
function installDocumentOverrides()       {
  if (typeof Document === "undefined" || !Document.prototype) {
    logger.warn("Document not available, skipping Document overrides");
    return;
  }
  installLastModifiedOverride(Document.prototype);
}


Object.defineProperty(exports,"parseLastModifiedWallClock",{enumerable:true,get:()=>parseLastModifiedWallClock});
Object.defineProperty(exports,"osOffsetMinutesEast",{enumerable:true,get:()=>osOffsetMinutesEast});
Object.defineProperty(exports,"emulatedOsOffset",{enumerable:true,get:()=>emulatedOsOffset});
Object.defineProperty(exports,"lastModifiedEpoch",{enumerable:true,get:()=>lastModifiedEpoch});
Object.defineProperty(exports,"installLastModifiedOverride",{enumerable:true,get:()=>installLastModifiedOverride});
Object.defineProperty(exports,"installDocumentOverrides",{enumerable:true,get:()=>installDocumentOverrides});
},
"src/content/injected/iframe-patching.ts":function(exports,require){
"use strict";
const {overrideRegistry}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {installOverride,stripConstruct,registerOverride,disguiseAsNative,stripExtensionFramesFromStack}=require("src/content/injected/function-masking.ts");
const {installLastModifiedOverride}=require("src/content/injected/document-overrides.ts");
const {seedFromBootstrap}=require("src/content/injected/bootstrap.ts");
const {installDateGetterOverridesOn}=require("src/content/injected/date-getters.ts");
const {installDateSetterOverridesOn}=require("src/content/injected/date-setters.ts");
const {installDateFormattingOverridesOn}=require("src/content/injected/date-formatting.ts");
const {installGetTimezoneOffsetOverrideOn,installDateTimeFormatOverridesOn}=require("src/content/injected/timezone-overrides.ts");
const {installDateConstructorOn}=require("src/content/injected/date-constructor.ts");
const {installTemporalOverridesOn}=require("src/content/injected/temporal.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Iframe geolocation + toString + timezone patching.
 *
 * Fingerprinting scripts bypass top-level overrides by reading from
 * inside a same-origin iframe's realm — the iframe gets its own fresh
 * globals that never passed through our injected script:
 *
 * 1. toString bypass — `iframeWindow.Function.prototype.toString` gives
 *    a clean reference for cross-checking our overrides.
 *
 * 2. Geolocation bypass — `iframe.contentWindow.navigator.geolocation`
 *    is a fresh instance with unpatched methods.
 *
 * 3. Timezone bypass — `iframe.contentWindow.Intl.DateTimeFormat` and
 *    `iframe.contentWindow.Date` see the real system timezone, because
 *    each iframe realm has its own Intl/Date globals.
 *
 * 4. Temporal bypass — `iframe.contentWindow.Temporal.Now.timeZoneId()`
 *    returns the real zone for the same reason.
 *
 * We fix all four by patching the iframe window synchronously on every
 * access path:
 * - contentWindow getter override (catches direct property access)
 * - DOM insertion wrappers (catches appendChild/innerHTML patterns)
 * - window[n] / frames[n] numeric indexing (caught via the same DOM
 *   insertion hooks — the iframe is in the DOM before the index is
 *   valid)
 *
 * Per-method `Date.prototype` overrides (getTimezoneOffset, the six
 * formatters, the seven getters, the six setters) install into each
 * iframe realm via the parameterized helpers exported from
 * `date-getters.ts`, `date-setters.ts`, `date-formatting.ts`, and
 * `timezone-overrides.ts`. Each realm captures its own native method
 * references for fallback paths, so cross-realm errors or disabled
 * spoofing still land inside the correct realm's native
 * implementation. This closes the "iframe-realm Date.prototype
 * methods" bypass that an earlier version of this module documented
 * as a gap.
 */












const logger = createLogger("INJ");

// Track which iframe windows have already been patched to avoid re-patching
const patchedIframeWindows = new WeakSet        ();

/**
 * Patch an iframe window's geolocation API and Function.prototype.toString
 * to use the shared spoofing state and override registry.
 *
 * Safe to call multiple times — subsequent calls for the same window are no-ops.
 */
function patchIframeWindow(iframeWindow        )       {
  if (iframeWindow.__ipgeoTimezoneInstalled || patchedIframeWindows.has(iframeWindow)) {
    logger.debug("[patchIframeWindow] already patched, skipping");
    return;
  }
  patchedIframeWindows.add(iframeWindow);
  // Seed spoofing state from the early bootstrap global if it hasn't been
  // consumed yet — covers a page that reaches into an iframe's Date/Intl
  // realm before touching the top-level ones.
  seedFromBootstrap();
  logger.debug("[patchIframeWindow] entering", {
    hasDocument: (() => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
        return !!(iframeWindow       ).document;
      } catch (err) {
        return `threw: ${err instanceof Error ? err.message : String(err)}`;
      }
    })(),
  });

  // ── 1. toString masking ──────────────────────────────────────────────
  try {
    logger.trace("Patching iframe window toString");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeFnProto = (iframeWindow       ).Function.prototype     
                            
                                           
     ;
    const iframeOrigToString = iframeFnProto.toString;
    const iframeOrigCall = iframeFnProto.call;

    // Derive the engine-specific "[native code]" surround format from
    // the iframe's own Number constructor. Same rationale as the main
    // window override: Firefox's native toString output is multi-line,
    // Chrome's is single-line, and CreepJS reconstructs expected
    // strings using this split.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeNumber = (iframeWindow       ).Number           ;
    // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment
    const numSrc         = (iframeOrigCall       ).call(iframeOrigToString, iframeNumber);
    const iframeNativeParts = numSrc.split("Number");
    const iframeNativeP1 = iframeNativeParts[0] ?? "function ";
    const iframeNativeP2 = iframeNativeParts[1] ?? "() { [native code] }";

    // Use method shorthand so the patched toString has no prototype/[[Construct]]
    // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: method shorthand destructuring for anti-fingerprint
    iframeFnProto.toString = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      toString(         )         {
        const nativeName = overrideRegistry.get(this               );
        if (nativeName !== undefined) {
          return iframeNativeP1 + nativeName + iframeNativeP2;
        }
        // Delegate the reject case to the iframe realm's native toString so it
        // produces the genuine builtin frame + per-engine message, then scrub
        // our injected-script frame from the thrown error — same fix and same
        // reasoning as the main-realm toString override (a hand-thrown error
        // would be missing the native frame that a clean browser shows).
        try {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any
          return (iframeOrigCall       ).call(iframeOrigToString, this)          ;
        } catch (err) {
          stripExtensionFramesFromStack(err);
          throw err;
        }
      },
    }.toString;
    logger.debug("[patchIframeWindow] section 1 (toString) complete");
  } catch (err) {
    logger.debug(
      "[patchIframeWindow] section 1 (toString) threw:",
      err instanceof Error ? err.message : String(err)
    );
    // Cross-origin iframes throw SecurityError — silently ignore
  }

  // ── 4. Intl.DateTimeFormat override ──────────────────────────────────
  // The iframe has its own Intl realm. Without patching, a page that
  // reads `iframe.contentWindow.Intl.DateTimeFormat().resolvedOptions()
  // .timeZone` gets the real system zone, trivially bypassing timezone
  // spoofing. Same rationale as the top-level override in
  // timezone-overrides.ts — we inject the spoofed identifier when the
  // caller doesn't supply an explicit timeZone, and leave explicit
  // zones untouched.
  //
  // Labeled block so a missing Intl realm skips only this section,
  // not the downstream Date / Temporal / cascade / lastModified
  // installs.
  intlSection: try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeIntl = (iframeWindow       ).Intl                           ;
    if (!iframeIntl?.DateTimeFormat) break intlSection;

    // Same shared installer the top-level realm uses — the DTF spoof
    // logic, explicit-timezone tracking, and error-path stack scrub live
    // in one place and cannot drift between realms. No `seed` hook here:
    // the iframe is patched after bootstrap has already run.
    installDateTimeFormatOverridesOn(iframeIntl);

    logger.debug("[patchIframeWindow] section 4 (Intl) complete");
  } catch (err) {
    logger.debug(
      "[patchIframeWindow] section 4 (Intl) threw:",
      err instanceof Error ? err.message : String(err)
    );
    // Cross-origin or missing Intl — silently ignore
  }

  // ── 5. Date constructor override ─────────────────────────────────────
  // Each iframe realm has its own Date global. Without patching,
  // `new iframe.contentWindow.Date("2024-01-01T12:00:00")` (ambiguous
  // local-time string) parses in the REAL system zone rather than the
  // spoofed zone, leaking both. Same adjustment logic as the top-level
  // override in date-constructor.ts. Intentionally reuses the top-level
  // `OriginalDate` (captured at module load before any overrides) as
  // the numeric epoch source — iframe and parent share the same UTC
  // clock, so this produces identical epoch values.
  //
  // Labeled block so a missing Date realm skips only this section,
  // not the downstream Temporal / cascade / lastModified installs.
  dateSection: try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const IframeOriginalDate = (iframeWindow       ).Date                               ;
    if (!IframeOriginalDate) break dateSection;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeFunctionProto = (iframeWindow       ).Function.prototype          ;

    // Same shared installer the top-level realm uses — the ambiguous-string
    // epoch adjustment, the no-`new` `Date()` spoofed-zone consistency fix,
    // static-method copying, and toString registration all live in one place
    // and cannot drift between realms. No `seed` hook here: the iframe is
    // patched after bootstrap has already run.
    installDateConstructorOn({
      target: iframeWindow,
      originalDate: IframeOriginalDate,
      functionProto: iframeFunctionProto,
    });

    logger.debug("[patchIframeWindow] section 5 (Date) complete");
  } catch (err) {
    logger.debug(
      "[patchIframeWindow] section 5 (Date) threw:",
      err instanceof Error ? err.message : String(err)
    );
    // Cross-origin or missing Date — silently ignore
  }

  // ── 6. Date.prototype methods (getters, setters, formatters,
  //      getTimezoneOffset) ───────────────────────────────────────────
  //
  // Each iframe realm has its own `Date.prototype`, independent of the
  // top-level's. Top-level overrides installed on the top-level
  // Date.prototype don't apply to Dates produced by the iframe's
  // constructor. Without this section, a page can trivially bypass
  // the per-method overrides by going through the iframe:
  //
  //     new iframe.contentWindow.Date().getHours()
  //     // ^ falls through to the iframe's unpatched native getHours,
  //     //   which returns the hour in the real system zone
  //
  // The four `install*OverridesOn` helpers below are the parameterized
  // variants of the top-level installers — the same implementation is
  // shared across realms. They accept a target Date.prototype and a bag
  // of THAT realm's native methods, so fall-through paths stay inside
  // the correct realm (no cross-realm calls on error paths).
  //
  // Ordering within this section matches the top-level init order:
  // getTimezoneOffset → formatters → getters → setters. Setters must
  // come last because their multi-argument "preserve current component"
  // branch reads through the spoofed getters.
  //
  // Labeled block so a missing Date.prototype (cross-origin
  // SecurityError) skips only this section, not the downstream
  // Temporal / cascade / lastModified installs.
  dateProtoSection: try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeDateProto = (iframeWindow       ).Date?.prototype                    ;
    if (!iframeDateProto) break dateProtoSection;

    // Capture the iframe realm's native Date.prototype method references
    // BEFORE we install any overrides on that prototype. These go into
    // the originals bags so each spoofed method's fall-through path
    // calls back into the iframe's native method rather than the
    // top-level's. Cross-realm fallbacks would work (the methods only
    // touch the instance's internal [[DateValue]] slot and that is
    // realm-agnostic) but keeping each realm self-contained is cleaner
    // and removes a class of potential realm-boundary bugs.
    //
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const origGetTzOffset = iframeDateProto.getTimezoneOffset;
    const getterOriginals                      = {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getHours: iframeDateProto.getHours,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getMinutes: iframeDateProto.getMinutes,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getSeconds: iframeDateProto.getSeconds,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getMilliseconds: iframeDateProto.getMilliseconds,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getDate: iframeDateProto.getDate,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getDay: iframeDateProto.getDay,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getMonth: iframeDateProto.getMonth,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getFullYear: iframeDateProto.getFullYear,
    };
    const setterOriginals                      = {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      setHours: iframeDateProto.setHours,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      setMinutes: iframeDateProto.setMinutes,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      setSeconds: iframeDateProto.setSeconds,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      setDate: iframeDateProto.setDate,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      setMonth: iframeDateProto.setMonth,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      setFullYear: iframeDateProto.setFullYear,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      setTime: iframeDateProto.setTime,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getMilliseconds: iframeDateProto.getMilliseconds,
    };
    const formattingOriginals                          = {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      toString: iframeDateProto.toString,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      toDateString: iframeDateProto.toDateString,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      toTimeString: iframeDateProto.toTimeString,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      toLocaleString: iframeDateProto.toLocaleString,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      toLocaleDateString: iframeDateProto.toLocaleDateString,
      // eslint-disable-next-line @typescript-eslint/unbound-method
      toLocaleTimeString: iframeDateProto.toLocaleTimeString,
    };

    // Install in the same order as top-level index.ts: getTimezoneOffset,
    // formatters, getters, setters. Each call is defensive — individual
    // installers swallow per-method failures internally so a bad override
    // on one method doesn't prevent others from installing.
    installGetTimezoneOffsetOverrideOn(iframeDateProto, origGetTzOffset);
    installDateFormattingOverridesOn(iframeDateProto, formattingOriginals);
    installDateGetterOverridesOn(iframeDateProto, getterOriginals);
    installDateSetterOverridesOn(iframeDateProto, setterOriginals);

    logger.debug("[patchIframeWindow] section 6 (Date.prototype methods) complete");
  } catch (err) {
    logger.debug(
      "[patchIframeWindow] section 6 (Date.prototype methods) threw:",
      err instanceof Error ? err.message : String(err)
    );
    // Cross-origin or missing Date.prototype — silently skip
  }

  // ── 7. Temporal.Now override ─────────────────────────────────────────
  // Temporal is feature-detected; skip when unavailable in the iframe's
  // realm. Same override pattern as the top-level temporal.ts:
  // `timeZoneId()` returns the spoofed identifier, and every
  // `plain*ISO` / `zonedDateTimeISO` method substitutes the spoofed zone
  // only when no explicit timezone argument was provided.
  //
  // Labeled block so a missing Temporal realm skips only this section,
  // not the downstream cascade / lastModified installs. This was the
  // root cause of a Safari-only `iframe.contentDocument.lastModified`
  // leak: Safari doesn't ship Temporal, so a bare `return` here
  // aborted patchIframeWindow before section 9 could run and patched
  // Document.prototype never got the spoofed getter.
  temporalSection: try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeTemporal = (iframeWindow       ).Temporal                               ;
    if (!iframeTemporal?.Now) break temporalSection;

    // Same shared installer the top-level realm uses — the Now spoofing
    // logic and the ZonedDateTime offset accessor scrub live in one place
    // and cannot drift between realms. No `seed` hook here: the iframe is
    // patched after bootstrap has already run.
    installTemporalOverridesOn(iframeTemporal);

    logger.debug("[patchIframeWindow] section 7 (Temporal) complete");
  } catch (err) {
    logger.debug(
      "[patchIframeWindow] section 7 (Temporal) threw:",
      err instanceof Error ? err.message : String(err)
    );
    // Temporal unavailable or cross-origin — silently ignore
  }

  // ── 8. Nested-iframe cascade ─────────────────────────────────────────
  // A same-origin iframe's document has its own HTMLIFrameElement
  // prototype, its own Node/Element prototypes, and its own document
  // tree that the top-level MutationObserver cannot see. Without
  // patching these, a nested iframe created from inside the outer
  // iframe — via `outerDoc.write("<iframe>")`, `innerHTML`, or any DOM
  // method called on the outer iframe's own Node.prototype — escapes
  // every patching vector and leaks real geolocation when
  // `nested.contentWindow.navigator.geolocation` is read.
  //
  // We mirror the top-level `installIframePatching` and
  // `installDomInsertionWrapping` onto the iframe's own realm so the
  // patching cascades recursively: a nested iframe gets the same
  // treatment, and a grand-nested iframe gets it too.
  //
  // All shape/descriptor checks must use tag-name / duck-typing rather
  // than `instanceof` — elements created in the iframe's realm are NOT
  // instances of the top-level `HTMLIFrameElement` constructor, so
  // `node instanceof HTMLIFrameElement` (and similar) is always false
  // across realm boundaries.
  try {
    /** Cross-realm-safe iframe detection: check tag name rather than instanceof. */
    const isIframe = (node         )                            => {
      return (
        node !== null &&
        typeof node === "object" &&
        (node                         ).nodeType === 1 &&
        (node                        ).tagName === "IFRAME"
      );
    };

    /**
     * Scan a node and its descendants for iframes and patch their
     * contentWindows. Equivalent to top-level `scanAndPatchIframes`
     * but realm-agnostic — safe to call with nodes from any realm.
     */
    const scanAndPatchIframesHere = (node                         )       => {
      if (!node) return;
      try {
        if (isIframe(node) && node.contentWindow) {
          patchIframeWindow(node.contentWindow);
        }
        // Descendants: use querySelectorAll if available (Element /
        // DocumentFragment / Document all have it). Returns an empty
        // NodeList when no iframes match, so this is safe on nodes that
        // aren't themselves iframes.
        const queryable = node                
                                                       
         ;
        if (typeof queryable.querySelectorAll === "function") {
          const nested = queryable.querySelectorAll("iframe");
          for (let i = 0; i < nested.length; i += 1) {
            const ifr = nested[i]                                ;
            if (ifr.contentWindow) {
              try {
                patchIframeWindow(ifr.contentWindow);
              } catch {
                // cross-origin
              }
            }
          }
        }
      } catch {
        // cross-origin or detached node — silently skip
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeHTMLIFrameElementCtor = (iframeWindow       ).HTMLIFrameElement   
                                       ;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeNodeCtor = (iframeWindow       ).Node                                     ;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeElementCtor = (iframeWindow       ).Element                                     ;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeMutationObserverCtor = (iframeWindow       ).MutationObserver   
                                                                  ;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const iframeDocumentFragmentCtor = (iframeWindow       ).DocumentFragment   
                                              ;

    // ── 7a. HTMLIFrameElement.prototype accessors ──────────────────────
    // So `nested.contentWindow` (read from inside the outer iframe)
    // triggers patchIframeWindow on the nested window before the caller
    // sees it.
    if (iframeHTMLIFrameElementCtor?.prototype) {
      const proto = iframeHTMLIFrameElementCtor.prototype;

      const cwDesc = Object.getOwnPropertyDescriptor(proto, "contentWindow");
      if (cwDesc?.get) {
        // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the wrapper
        const origCWGet = cwDesc.get;
        const cwGetter = stripConstruct(function (                       )                     {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          const win = origCWGet.call(this);
          if (win) {
            try {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
              patchIframeWindow(win);
            } catch {
              // cross-origin
            }
          }
          return win;
        });
        registerOverride(cwGetter, "contentWindow");
        disguiseAsNative(cwGetter, "contentWindow", 0);
        Object.defineProperty(proto, "contentWindow", {
          get: cwGetter,
          configurable: cwDesc.configurable,
          enumerable: cwDesc.enumerable,
        });
      }

      const cdDesc = Object.getOwnPropertyDescriptor(proto, "contentDocument");
      if (cdDesc?.get) {
        // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the wrapper
        const origCDGet = cdDesc.get;
        const cdGetter = stripConstruct(function (                       )                  {
          // Access contentWindow via our patched getter to cascade
          // patching, then return the original contentDocument.
          const win = this.contentWindow;
          void win;

          return origCDGet.call(this)                   ;
        });
        registerOverride(cdGetter, "contentDocument");
        disguiseAsNative(cdGetter, "contentDocument", 0);
        Object.defineProperty(proto, "contentDocument", {
          get: cdGetter,
          configurable: cdDesc.configurable,
          enumerable: cdDesc.enumerable,
        });
      }
    }

    // ── 7b. Node.prototype / Element.prototype insertion wrappers ──────
    // Same wrappers `installDomInsertionWrapping` installs at the top
    // level, but on the iframe's own realm. Synchronously scans
    // inserted subtrees for iframes and patches them before the next
    // line of JS runs (arkenfox's `window[n]` race).
    if (iframeNodeCtor?.prototype) {
      const nodeProto = iframeNodeCtor.prototype                
                                       
                                                        
                                                 
       ;

      const origAppendChild = nodeProto.appendChild;

      const origInsertBefore = nodeProto.insertBefore;

      const origReplaceChild = nodeProto.replaceChild;

      installOverride(nodeProto, "appendChild", function                 (            node   )    {
        const isFrag =
          iframeDocumentFragmentCtor !== undefined && node instanceof iframeDocumentFragmentCtor;
        const children              = isFrag
          ? Array.from((node                                       ).childNodes)
          : [];
        const result = origAppendChild.call(this, node)     ;
        if (isFrag) {
          for (const c of children) scanAndPatchIframesHere(c);
        } else {
          scanAndPatchIframesHere(node);
        }
        return result;
      });

      installOverride(nodeProto, "insertBefore", function  
                       
       (            node   , ref             )    {
        const isFrag =
          iframeDocumentFragmentCtor !== undefined && node instanceof iframeDocumentFragmentCtor;
        const children              = isFrag
          ? Array.from((node                                       ).childNodes)
          : [];
        const result = origInsertBefore.call(this, node, ref)     ;
        if (isFrag) {
          for (const c of children) scanAndPatchIframesHere(c);
        } else {
          scanAndPatchIframesHere(node);
        }
        return result;
      });

      installOverride(nodeProto, "replaceChild", function  
                       
       (            node      , old   )    {
        const isFrag =
          iframeDocumentFragmentCtor !== undefined && node instanceof iframeDocumentFragmentCtor;
        const children              = isFrag
          ? Array.from((node                                       ).childNodes)
          : [];
        const result = origReplaceChild.call(this, node, old)     ;
        if (isFrag) {
          for (const c of children) scanAndPatchIframesHere(c);
        } else {
          scanAndPatchIframesHere(node);
        }
        return result;
      });
    }

    if (iframeElementCtor?.prototype) {
      const elProto = iframeElementCtor.prototype                
                                                         
                                                          
                                                              
                                                                                    
                                                                        
       ;

      const origAppend = elProto.append;

      const origPrepend = elProto.prepend;

      const origReplaceWith = elProto.replaceWith;

      const origInsertAdjacentElement = elProto.insertAdjacentElement;

      const origInsertAdjacentHTML = elProto.insertAdjacentHTML;

      installOverride(
        elProto,
        "append",
        function (               ...nodes                      )       {
          origAppend.apply(this, nodes);
          for (const n of nodes) {
            if (typeof n !== "string") scanAndPatchIframesHere(n);
          }
        }
      );

      installOverride(
        elProto,
        "prepend",
        function (               ...nodes                      )       {
          origPrepend.apply(this, nodes);
          for (const n of nodes) {
            if (typeof n !== "string") scanAndPatchIframesHere(n);
          }
        }
      );

      installOverride(
        elProto,
        "replaceWith",
        function (               ...nodes                      )       {
          origReplaceWith.apply(this, nodes);
          for (const n of nodes) {
            if (typeof n !== "string") scanAndPatchIframesHere(n);
          }
        }
      );

      installOverride(
        elProto,
        "insertAdjacentElement",
        function (               position                , element         )                 {
          const result = origInsertAdjacentElement.call(this, position, element);
          scanAndPatchIframesHere(element);
          return result;
        }
      );

      installOverride(
        elProto,
        "insertAdjacentHTML",
        function (               position                , text        )       {
          origInsertAdjacentHTML.call(this, position, text);
          scanAndPatchIframesHere(this.parentElement ?? this);
        }
      );

      // innerHTML setter — catches the `div.innerHTML = "<iframe>"`
      // arkenfox pattern from inside the iframe's realm.
      const innerHTMLDesc = Object.getOwnPropertyDescriptor(elProto, "innerHTML");
      if (innerHTMLDesc?.set) {
        // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the wrapper
        const origInnerHTMLSet = innerHTMLDesc.set;
        const innerHTMLSetter = stripConstruct(function (               value        ) {
          origInnerHTMLSet.call(this, value);
          scanAndPatchIframesHere(this);
        });
        registerOverride(innerHTMLSetter, "innerHTML");
        disguiseAsNative(innerHTMLSetter, "innerHTML", 1);
        Object.defineProperty(elProto, "innerHTML", {
          // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: passing original getter descriptor to Object.defineProperty
          get: innerHTMLDesc.get,
          set: innerHTMLSetter,
          configurable: innerHTMLDesc.configurable,
          enumerable: innerHTMLDesc.enumerable,
        });
      }
    }

    // ── 7c. MutationObserver fallback on the iframe's document ─────────
    // Same fallback as the top level — catches anything the wrappers
    // miss (most notably iframes the HTML parser materializes via
    // `document.write`, which goes through neither our DOM wrappers
    // nor the contentWindow getter until something touches the node).
    if (iframeMutationObserverCtor) {
      const iframeObserver = new iframeMutationObserverCtor((mutations) => {
        for (const mutation of mutations) {
          for (const addedNode of Array.from(mutation.addedNodes)) {
            scanAndPatchIframesHere(addedNode);
          }
        }
      });
      const iframeDoc = iframeWindow.document;
      if (iframeDoc.documentElement) {
        iframeObserver.observe(iframeDoc.documentElement, {
          childList: true,
          subtree: true,
        });
      } else {
        // documentElement isn't created yet (rare for about:blank; more
        // common when patching happens before DOMContentLoaded). Defer
        // until it exists.
        iframeDoc.addEventListener(
          "DOMContentLoaded",
          () => {
            if (iframeDoc.documentElement) {
              iframeObserver.observe(iframeDoc.documentElement, {
                childList: true,
                subtree: true,
              });
            }
          },
          { once: true }
        );
      }
    }

    // Scan whatever iframes the outer iframe already contains at patch
    // time — the MutationObserver only fires for future insertions, so
    // without this we'd miss iframes that were materialized before the
    // outer iframe's contentWindow was first accessed.
    try {
      if (iframeWindow.document.documentElement) {
        scanAndPatchIframesHere(iframeWindow.document.documentElement);
      }
    } catch {
      // cross-origin or detached — silently skip
    }

    logger.debug("[patchIframeWindow] section 8 (nested-iframe cascade) complete");
  } catch (err) {
    logger.debug(
      "[patchIframeWindow] section 8 (nested-iframe cascade) threw:",
      err instanceof Error ? err.message : String(err)
    );
    // Cross-origin or missing constructors — silently ignore
  }

  // ── 9. Document.prototype.lastModified ───────────────────────────────
  // Each iframe realm has its own `Document.prototype`, which means
  // `iframe.contentDocument.lastModified` reads through the iframe's
  // un-patched accessor and leaks the real system timezone. This is
  // one of TZP's primary ground-truth sources for detecting spoofing —
  // closing it removes the single highest-signal cross-surface leak.
  //
  // Safari quirk: WebKit treats about:blank iframes as cross-origin
  // relative to their parent, so `(iframeWindow as any).Document`
  // throws SecurityError. But `iframe.contentDocument.lastModified`
  // itself still succeeds when read from the parent — leaking the
  // real-zone string. To cover that case, we reach into the iframe's
  // `Document.prototype` through the Document *instance* rather than
  // through the iframe's window global, which sidesteps Safari's
  // realm-access gating.
  try {
    let iframeDocumentProto                = null;
    let pathTaken                                                 = "none";
    let windowDocErr                = null;
    let windowDocumentErr                = null;

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
      const iframeDocumentCtor = (iframeWindow       ).Document   
                                         ;
      if (iframeDocumentCtor?.prototype) {
        iframeDocumentProto = iframeDocumentCtor.prototype;
        pathTaken = "window.Document";
      }
    } catch (err) {
      windowDocErr = err instanceof Error ? err.message : String(err);
      // Safari gates Document access on the iframe window global —
      // fall through to the instance-based path below.
    }
    if (iframeDocumentProto === null) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
        const doc = (iframeWindow       ).document                               ;
        if (doc) {
          iframeDocumentProto = Object.getPrototypeOf(doc)                 ;
          pathTaken = "window.document";
        }
      } catch (err) {
        windowDocumentErr = err instanceof Error ? err.message : String(err);
        // If even this access throws, the iframe is genuinely
        // inaccessible — nothing more we can do from the content script.
      }
    }

    logger.debug("[lastModified-patch] iframe realm access result", {
      pathTaken,
      windowDocErr,
      windowDocumentErr,
      hasProto: iframeDocumentProto !== null,
    });

    if (iframeDocumentProto) {
      installLastModifiedOverride(iframeDocumentProto);
      logger.debug("[lastModified-patch] installed on iframe Document.prototype", {
        pathTaken,
      });
    } else {
      logger.debug(
        "[lastModified-patch] could not reach iframe Document.prototype — iframe.contentDocument.lastModified will leak real zone"
      );
    }
  } catch (err) {
    logger.debug(
      "[lastModified-patch] outer try caught error (cross-origin or missing Document):",
      err instanceof Error ? err.message : String(err)
    );
  }

}

/** Scan a node (and descendants) for iframes and patch their windows. */
function scanAndPatchIframes(node      )       {
  if (node instanceof HTMLIFrameElement) {
    if (node.contentWindow) {
      try {
        logger.trace("Iframe patching: scanning iframe", { src: node.src || "(no src)" });
        patchIframeWindow(node.contentWindow);
      } catch {
        /* cross-origin */
      }
    }
  }
  if (node instanceof Element) {
    for (const iframe of Array.from(node.querySelectorAll("iframe"))) {
      if (iframe.contentWindow) {
        try {
          logger.trace("Iframe patching: scanning iframe", { src: iframe.src || "(no src)" });
          patchIframeWindow(iframe.contentWindow);
        } catch {
          /* cross-origin */
        }
      }
    }
  }
}

/**
 * Install contentWindow/contentDocument getter overrides on HTMLIFrameElement.prototype.
 * Called by index.ts during initialization.
 */
function installIframePatching()       {
  // Override HTMLIFrameElement.prototype.contentWindow getter to patch
  // the iframe's toString synchronously on first access.
  const iframeContentWindowDesc = Object.getOwnPropertyDescriptor(
    HTMLIFrameElement.prototype,
    "contentWindow"
  );
  if (iframeContentWindowDesc?.get) {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the wrapper
    const originalContentWindowGet = iframeContentWindowDesc.get;
    // Wrap via stripConstruct so the getter has no prototype/[[Construct]]

    const contentWindowGetter = stripConstruct(function (
                             
    )                     {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const win = originalContentWindowGet.call(this);
      if (win) {
        try {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
          patchIframeWindow(win);
        } catch {
          // Ignore cross-origin errors
        }
      }
      return win;
    });
    registerOverride(contentWindowGetter, "contentWindow");
    disguiseAsNative(contentWindowGetter, "contentWindow", 0);
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      get: contentWindowGetter,
      configurable: iframeContentWindowDesc.configurable,
      enumerable: iframeContentWindowDesc.enumerable,
    });
  }

  // Also intercept contentDocument for completeness — some tests access
  // the iframe's document to get Function.prototype.toString from there.
  const iframeContentDocDesc = Object.getOwnPropertyDescriptor(
    HTMLIFrameElement.prototype,
    "contentDocument"
  );
  if (iframeContentDocDesc?.get) {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the wrapper
    const originalContentDocGet = iframeContentDocDesc.get;

    const contentDocGetter = stripConstruct(function (                       )                  {
      // Trigger contentWindow patching first
      const win = this.contentWindow; // uses our patched getter above
      void win; // ensure side-effect
      return originalContentDocGet.call(this);
    });
    registerOverride(contentDocGetter, "contentDocument");
    disguiseAsNative(contentDocGetter, "contentDocument", 0);
    Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", {
      get: contentDocGetter,
      configurable: iframeContentDocDesc.configurable,
      enumerable: iframeContentDocDesc.enumerable,
    });
  }
}


Object.defineProperty(exports,"patchIframeWindow",{enumerable:true,get:()=>patchIframeWindow});
Object.defineProperty(exports,"scanAndPatchIframes",{enumerable:true,get:()=>scanAndPatchIframes});
Object.defineProperty(exports,"installIframePatching",{enumerable:true,get:()=>installIframePatching});
},
"src/content/injected/dom-insertion.ts":function(exports,require){
"use strict";
const {scanAndPatchIframes}=require("src/content/injected/iframe-patching.ts");
const {originalAppendChild,originalInsertBefore,originalReplaceChild,originalAppend,originalPrepend,originalReplaceWith,originalInsertAdjacentElement,originalInsertAdjacentHTML}=require("src/content/injected/state.ts");
const {installOverride,registerOverride,disguiseAsNative,stripConstruct}=require("src/content/injected/function-masking.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * DOM insertion method wrapping.
 *
 * Arkenfox creates iframes via innerHTML + appendChild and immediately
 * accesses window[numberOfIframes] synchronously. MutationObserver is
 * async and fires too late. We wrap DOM insertion methods to synchronously
 * scan inserted nodes for iframes and patch them before the next line
 * of JS executes.
 */





const logger = createLogger("INJ");

/**
 * Install DOM insertion method wrappers and MutationObserver fallback.
 * Called by index.ts during initialization.
 */
function installDomInsertionWrapping()       {
  // Wrap Node.prototype.appendChild
  // When a DocumentFragment is appended, its children move to the parent
  // and the fragment becomes empty. We snapshot children before insertion.
  installOverride(Node.prototype, "appendChild", function                 (            node   )    {
    const isFragment = node instanceof DocumentFragment;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const children         = isFragment ? Array.from((node       ).childNodes            ) : [];
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-explicit-any
    const result = originalAppendChild.call(this, node)       ;
    if (isFragment) {
      logger.trace("DOM insertion (appendChild): DocumentFragment, scanning children");
      for (const child of children) scanAndPatchIframes(child);
    } else {
      scanAndPatchIframes(node);
    }

    return result;
  });

  // Wrap Node.prototype.insertBefore
  installOverride(Node.prototype, "insertBefore", function  
                   
   (            node   , ref             )    {
    const isFragment = node instanceof DocumentFragment;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const children         = isFragment ? Array.from((node       ).childNodes            ) : [];
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-explicit-any
    const result = originalInsertBefore.call(this, node, ref)       ;
    if (isFragment) {
      for (const child of children) scanAndPatchIframes(child);
    } else {
      scanAndPatchIframes(node);
    }

    return result;
  });

  // Wrap Node.prototype.replaceChild
  installOverride(Node.prototype, "replaceChild", function  
                   
   (            node      , old   )    {
    const isFragment = node instanceof DocumentFragment;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access
    const children         = isFragment ? Array.from((node       ).childNodes            ) : [];
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-explicit-any
    const result = originalReplaceChild.call(this, node, old)       ;
    if (isFragment) {
      for (const child of children) scanAndPatchIframes(child);
    } else {
      scanAndPatchIframes(node);
    }

    return result;
  });

  // Wrap Element.prototype.append
  installOverride(
    Element.prototype,
    "append",
    function (               ...nodes                   )       {
      originalAppend.apply(this, nodes);
      for (const n of nodes) {
        if (n instanceof Node) scanAndPatchIframes(n);
      }
    }
  );

  // Wrap Element.prototype.prepend
  installOverride(
    Element.prototype,
    "prepend",
    function (               ...nodes                   )       {
      originalPrepend.apply(this, nodes);
      for (const n of nodes) {
        if (n instanceof Node) scanAndPatchIframes(n);
      }
    }
  );

  // Wrap Element.prototype.replaceWith
  installOverride(
    Element.prototype,
    "replaceWith",
    function (               ...nodes                   )       {
      originalReplaceWith.apply(this, nodes);
      for (const n of nodes) {
        if (n instanceof Node) scanAndPatchIframes(n);
      }
    }
  );

  // Wrap Element.prototype.insertAdjacentElement
  installOverride(
    Element.prototype,
    "insertAdjacentElement",
    function (               position                , element         )                 {
      const result = originalInsertAdjacentElement.call(this, position, element);
      scanAndPatchIframes(element);
      return result;
    }
  );

  // Wrap Element.prototype.insertAdjacentHTML — parses HTML string which
  // may contain <iframe> elements. After insertion we scan the parent.
  installOverride(
    Element.prototype,
    "insertAdjacentHTML",
    function (               position                , text        )       {
      originalInsertAdjacentHTML.call(this, position, text);
      logger.trace("DOM insertion (insertAdjacentHTML): scanning for iframes");
      scanAndPatchIframes(this.parentElement ?? this);
    }
  );

  // Wrap innerHTML setter — arkenfox uses div.innerHTML = `<iframe>` then
  // appends the div. We intercept innerHTML to patch iframes immediately.
  const innerHTMLDesc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  if (innerHTMLDesc?.set) {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: re-bound via .call(this) inside the wrapper
    const originalInnerHTMLSet = innerHTMLDesc.set;

    const innerHTMLSetter = stripConstruct(function (               value        ) {
      originalInnerHTMLSet.call(this, value);
      logger.trace("DOM insertion (innerHTML): scanning for iframes");
      scanAndPatchIframes(this);
    });
    registerOverride(innerHTMLSetter, "innerHTML");
    disguiseAsNative(innerHTMLSetter, "innerHTML", 1);
    Object.defineProperty(Element.prototype, "innerHTML", {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: passing original getter descriptor to Object.defineProperty
      get: innerHTMLDesc.get,
      set: innerHTMLSetter,
      configurable: innerHTMLDesc.configurable,
      enumerable: innerHTMLDesc.enumerable,
    });
  }

  // Fallback: MutationObserver for edge cases (e.g., iframes created by
  // browser internals or patterns we haven't wrapped).
  const iframeObserver = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of Array.from(mutation.addedNodes)) {
        scanAndPatchIframes(node);
      }
    }
  });

  if (document.documentElement) {
    iframeObserver.observe(document.documentElement, { childList: true, subtree: true });
  }
}


Object.defineProperty(exports,"installDomInsertionWrapping",{enumerable:true,get:()=>installDomInsertionWrapping});
},
"src/content/injected/worker-patching.ts":function(exports,require){
"use strict";
const {nativeFractionalOffset,ANNOUNCE_EVENT_NAME}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {registerOverride,disguiseAsNative,stripConstruct,stripExtensionFramesFromStack}=require("src/content/injected/function-masking.ts");
const {seedFromBootstrap}=require("src/content/injected/bootstrap.ts");
const {createRelayedWorker,installWorkerRelay,relayApplies}=require("src/content/injected/worker-relay.ts");
const {COMPOSE_DATA_SOURCE}=require("src/content/injected/worker-data-url.ts");
const {buildWorkerSpoofCore}=require("src/shared/worker-payload.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Worker constructor interception for timezone spoofing inside Workers.
 *
 * Web Workers run in a separate global scope where content-script overrides
 * don't apply. This module wraps `window.Worker`, `window.SharedWorker`, and
 * `navigator.serviceWorker.register` so every worker the page spawns gets
 * our timezone-spoofing payload prepended before its real code executes.
 *
 * ## Strategy: do nothing at the URL layer that the site didn't already commit to
 *
 * Our top priority is NOT breaking pages. Blob-URL wrapping is the only way
 * to inject into a Worker whose source we can't reach as bytes, but it
 * carries real cost: on strict-CSP origins `blob:` is refused in
 * `worker-src`, and even when allowed, `self.location` inside the worker
 * shifts from the real URL to `blob:...` — which can break relative
 * `fetch`, relative `import`, and any code that reads its own URL. So:
 *
 *   - **URL-based workers** (`new Worker("/path/worker.js")`,
 *     `new Worker(new URL(...))`, module workers, SharedWorker with a URL,
 *     `navigator.serviceWorker.register(url)`) — we do NOT rewrite to a
 *     blob. We announce the URL to the background script's
 *     `webRequest.filterResponseData` listener (Firefox only) and pass the
 *     original URL through to the real constructor. On Firefox the filter
 *     prepends our payload to the response bytes; on Chromium/Safari the
 *     announce is a no-op (no listener) and the worker runs unpatched —
 *     a documented engine limit, not a site-break risk.
 *
 *   - **Inline workers** (`new Worker(URL.createObjectURL(blob))` or
 *     `new Worker("data:application/javascript,...")`) — the site itself
 *     already chose blob/data URLs, and we wrap these. A `blob:` worker's
 *     replacement is also `blob:`, so a CSP that allowed the site's worker
 *     allows ours. A `data:` worker becomes `blob:`, which a CSP that
 *     allows `data:` workers but not `blob:` ones refuses (a known gap).
 *
 * This split is strictly better than the prior "always blob-wrap" design:
 * URL-based workers stop triggering CSP violations on strict-CSP origins
 * entirely, and inline workers stay covered on every engine.
 *
 * ## Supported construction patterns (inline blob-wrap):
 *
 *   - `new Worker(URL.createObjectURL(new Blob([...])))`
 *   - `new Worker("data:application/javascript,...")`
 *   - Same for `new SharedWorker(...)`
 *
 * ## Coverage by engine:
 *
 *   | Pattern               | Firefox | Chromium | Safari |
 *   |-----------------------|---------|----------|--------|
 *   | URL classic Worker    | ✓ (filter) | –     | –      |
 *   | URL module Worker     | ✓ (filter) | –     | –      |
 *   | URL SharedWorker      | ✓ (filter) | –     | –      |
 *   | ServiceWorker register| ✓ (filter) | –     | –      |
 *   | blob URL Worker       | ✓ (wrap)   | ✓ (wrap) | ✓ (wrap) |
 *   | data URL Worker       | ✓ (wrap)   | ✓ (wrap) | ✓ (wrap) |
 *
 *   "–" means the worker runs unpatched — we do nothing that could break
 *   the site. The leak is documented as an engine-level limitation.
 *
 * ## Settings delivery
 *
 * The payload bakes in the current timezone at construction time, and
 * settings arrive asynchronously after `document_start`. A dedicated inline
 * classic worker created before they arrive is held: the page gets a native
 * `Worker` running a small relay (`worker-relay.ts`) from the same scheme it
 * passed, and the relay starts the page's code with the payload once the
 * settings event lands, forwarding messages both ways. If settings don't
 * arrive within `SETTINGS_WAIT_TIMEOUT`, held workers start unpatched and
 * later ones take the direct path. Pages that use Trusted Types or have
 * shared memory, untracked blob URLs, module workers, and SharedWorker keep
 * the direct path, so their early workers still see the real zone.
 *
 * If the user changes timezone mid-session, already-running workers keep the
 * old timezone (inherent to worker process isolation — we can't reach them).
 */








const logger = createLogger("INJ");

/**
 * Announce an imminent worker-script fetch to the content script, which
 * forwards it to the background. The background adds `url` to a short-
 * lived allowlist so its webRequest.filterResponseData listener knows
 * to modify the next HTTP response for that URL.
 *
 * On Chromium/Safari nothing is listening on the background side, so
 * this is a harmless no-op there. We send it unconditionally rather
 * than gating on engine detection because (a) it's cheap and (b) it
 * keeps the code-paths symmetric across engines.
 *
 * The dispatch is a CustomEvent on window (synchronous) which the
 * content script catches and forwards via `browser.runtime.sendMessage`.
 * That sendMessage is async, so there's a tiny window where the worker
 * fetch can race ahead of the allowlist being populated — the background
 * listener short-circuits cleanly on a miss, so the failure mode is
 * "worker runs unpatched" (site works, leak on that one load) rather
 * than "site broken."
 */
function announceWorkerFetch(url        )       {
  try {
    const event = new CustomEvent(ANNOUNCE_EVENT_NAME, { detail: { url } });
    window.dispatchEvent(event);
  } catch (err) {
    logger.debug("[worker-patching] announceWorkerFetch failed:", err);
  }
}

/**
 * Resolve a scriptURL argument to an absolute http(s) URL against the
 * current document, or return null if the argument is a blob/data URL
 * (which never hits the network and therefore can't be announced to the
 * webRequest filter).
 */
function resolveAnnounceableUrl(scriptURL              )                {
  const raw = scriptURL instanceof URL ? scriptURL.href : String(scriptURL);
  if (raw.startsWith("blob:") || raw.startsWith("data:")) return null;
  try {
    return new URL(raw, window.location.href).href;
  } catch {
    return null;
  }
}

// ── Original constructors ────────────────────────────────────────────

const OriginalWorker                            =
  typeof Worker !== "undefined" ? Worker : undefined;

const OriginalSharedWorker                                  =
  typeof SharedWorker !== "undefined" ? SharedWorker : undefined;

// ── Blob-URL tracking ────────────────────────────────────────────────
//
// Strict-CSP origins (like geospoof.com) may allow `worker-src blob:`
// but forbid `blob:` under `connect-src`, `script-src`, and
// `script-src-elem`. Every technique for reading a blob URL's bytes
// at runtime hits one of those directives:
//
//   - `fetch(blobUrl)` / `XMLHttpRequest` → `connect-src`
//   - `importScripts(blobUrl)` inside a worker → `script-src-elem`
//   - `<script src="blob:...">` → `script-src-elem`
//
// The one path CSP does NOT gate is holding a reference to the `Blob`
// object itself. `URL.createObjectURL(blob)` runs synchronously in the
// page context and merely mints an opaque URL handle — by shimming it
// we can capture each Blob before it's anonymized, keyed by the
// returned URL string. When the page later calls `new Worker(blobUrl)`
// we look up the original Blob, compose `new Blob([payload, origBlob])`
// (an in-memory operation, no CSP involvement), and hand the resulting
// URL to the real Worker constructor.
//
// `new Blob([string, Blob])` is well-specified and works in every
// browser we support — the Blob spec accepts both BlobPart types and
// concatenates them in order.
//
// We use a WeakRef-based map to avoid preventing the page's Blobs from
// being garbage-collected — `URL.revokeObjectURL` is the page's signal
// that it's done with the URL, at which point we drop our reference.

                             
                     
 

const trackedBlobs = new Map                           ();

/**
 * Install overrides on `URL.createObjectURL` / `URL.revokeObjectURL`
 * so we can intercept inline Worker construction without going through
 * any CSP-gated fetch path.
 *
 * Called at `document_start` before any page script runs. Safe to call
 * more than once (idempotent) but there's no reason to.
 */
function installBlobUrlTracking()       {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;

  const OriginalCreateObjectURL = URL.createObjectURL.bind(URL);
  const OriginalRevokeObjectURL = URL.revokeObjectURL.bind(URL);

  const spoofedCreateObjectURL = function createObjectURL(obj                    )         {
    const url = OriginalCreateObjectURL(obj);
    try {
      // Only track Blobs — MediaSource URLs aren't worker-eligible and
      // hoarding their references would leak memory for `<video>`
      // pages that churn through streams.
      if (typeof Blob !== "undefined" && obj instanceof Blob) {
        trackedBlobs.set(url, { ref: new WeakRef(obj) });
      }
    } catch {
      /* instanceof can throw in pathological cross-realm cases */
    }
    return url;
  };

  const spoofedRevokeObjectURL = function revokeObjectURL(url        )       {
    trackedBlobs.delete(url);
    return OriginalRevokeObjectURL(url);
  };

  // Wrap in method-shorthand (via stripConstruct) before disguising so the
  // installed functions have NO own `prototype` and NO `[[Construct]]` slot —
  // matching native static methods. `disguiseAsNative` alone can't achieve this
  // for a `function` expression, whose `prototype` is non-configurable and so
  // survives the delete; a page reading `hasOwnProperty(URL.createObjectURL,
  // "prototype")` would otherwise flag the override as non-native. This mirrors
  // the treatment `installOverride` gives every method override.
  const finalCreateObjectURL = stripConstruct(spoofedCreateObjectURL);
  registerOverride(finalCreateObjectURL, "createObjectURL");
  disguiseAsNative(finalCreateObjectURL, "createObjectURL", 1);
  const finalRevokeObjectURL = stripConstruct(spoofedRevokeObjectURL);
  registerOverride(finalRevokeObjectURL, "revokeObjectURL");
  disguiseAsNative(finalRevokeObjectURL, "revokeObjectURL", 1);

  try {
    Object.defineProperty(URL, "createObjectURL", {
      value: finalCreateObjectURL,
      writable: true,
      configurable: true,
      enumerable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: finalRevokeObjectURL,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  } catch (err) {
    logger.warn("[worker-patching] URL.createObjectURL override install failed:", err);
  }
}

/**
 * Return the Blob that was handed to `URL.createObjectURL` to mint the
 * given URL, or null if we don't have a live reference (URL not minted
 * through our override, revoked, or the blob was GC'd).
 */
function lookupTrackedBlob(url        )              {
  const entry = trackedBlobs.get(url);
  if (!entry) return null;
  const blob = entry.ref.deref();
  if (!blob) {
    trackedBlobs.delete(url);
    return null;
  }
  return blob;
}

/**
 * The page's source for a held inline worker (`worker-relay.ts`): the tracked
 * Blob for a `blob:` URL, or null when it's untracked, revoked, or collected
 * (today's pass-through); the URL itself for a `data:` URL, which the relay
 * composes from without any decoding here.
 */
function resolveRelaySource(urlStr        )                     {
  if (urlStr.startsWith("blob:")) {
    const blob = lookupTrackedBlob(urlStr);
    return blob ? { kind: "blob", blob } : null;
  }
  if (urlStr.startsWith("data:")) return { kind: "data", url: urlStr };
  return null;
}

// ── Inline worker payload (blob/data URL wrapping only) ──────────────

// The core spoofing payload is imported from `@/shared/worker-payload`
// so the content-script Worker wrapper and the Firefox-only
// `webRequest.filterResponseData` listener share exactly one source
// of truth. Any change to timezone overrides automatically applies
// to both paths.

/**
 * Wrapper that runs inside a blob-wrapped inline Worker to:
 *   1. Resolve `importScripts` relative paths against the original
 *      script URL (not the blob URL the Worker was instantiated from).
 *   2. Intercept `self.Worker` for nested Worker recursion — child
 *      workers spawned from within this Worker get the same spoofing
 *      core prepended if they are themselves inline.
 *
 * Only used when the original construction was inline (blob/data URL) —
 * URL-based workers are handled by the background network filter, which
 * leaves `self.location` intact and requires no wrapper.
 *
 * ## CSP note
 *
 * The wrapper never tries to load a blob URL over the network (no
 * `importScripts(blob:)`, no `fetch(blob:)`, no sync XHR). Strict-CSP
 * origins can allow `worker-src blob:` while forbidding `blob:` under
 * `connect-src` and `script-src`, which would block every such route.
 * Instead the wrapper shims `URL.createObjectURL` inside the worker
 * realm, captures each Blob the page hands to the URL API, and
 * composes a new `Blob([payload, origBlob])` at nested-Worker
 * construction time — pure in-memory concatenation, no CSP gate.
 */
const WORKER_WRAPPER = `
// --- Held data: worker detection ---
//
// Read before any page code runs, so a page that later patches
// WorkerLocation can't change the decision. True only inside a held data:
// worker (worker-relay.ts) and the nested data: workers composed from it;
// patched data: workers created after settings run as blob:.
var __gsSelfIsData = false;
try { __gsSelfIsData = self.location.protocol === "data:"; } catch(e) { /* keep false */ }

// --- Script base: the page URL at construction time ---
//
// Used by importScripts resolution and by nested workers. This line must stay
// the base placeholder's first occurrence in this template: the payload
// builders substitute only the first match of each placeholder.
var __gsScriptBase = __ORIGINAL_SCRIPT_URL__;

// --- data: URL composer (worker-data-url.ts) ---
${COMPOSE_DATA_SOURCE}
// --- Global-install helper (stealth) ---
//
// CreepJS's getClientCode() enumerates Object.getOwnPropertyNames(self)
// and flags any function-valued own property whose toString() doesn't
// match the native "[native code]" mould. We walk up self's prototype
// chain to find where the native lived, and install the replacement
// there — preserving native layout where self itself has no own
// property for the global.
var __installWorkerGlobal = function(name, value) {
  var target = self;
  var descriptor = Object.getOwnPropertyDescriptor(target, name);
  while (!descriptor) {
    target = Object.getPrototypeOf(target);
    if (!target) break;
    descriptor = Object.getOwnPropertyDescriptor(target, name);
  }
  if (!target) {
    try {
      Object.defineProperty(self, name, {
        value: value, writable: true, configurable: true, enumerable: false
      });
    } catch(e) {
      try { self[name] = value; } catch(e2) { /* non-writable */ }
    }
    return;
  }
  try {
    Object.defineProperty(target, name, {
      value: value,
      writable: descriptor.writable !== false,
      configurable: descriptor.configurable !== false,
      enumerable: !!descriptor.enumerable
    });
  } catch(e) {
    try {
      Object.defineProperty(self, name, {
        value: value, writable: true, configurable: true, enumerable: false
      });
    } catch(e2) {
      try { self[name] = value; } catch(e3) { /* non-writable */ }
    }
  }
};

// --- importScripts relative-path resolution ---
(function() {
  if (typeof self.importScripts !== "function") return;
  var origImportScripts = self.importScripts;
  var scriptBase = __gsScriptBase;
  var spoofedImportScripts = function importScripts() {
    var resolved = [];
    for (var i = 0; i < arguments.length; i++) {
      try {
        resolved.push(new URL(arguments[i], scriptBase).href);
      } catch(e) {
        resolved.push(arguments[i]);
      }
    }
    return origImportScripts.apply(self, resolved);
  };
  if (typeof __register === "function") __register(spoofedImportScripts, "importScripts");
  __installWorkerGlobal("importScripts", spoofedImportScripts);
})();

// --- URL.createObjectURL tracking (inside the worker) ---
//
// Workers can call URL.createObjectURL(blob) the same way windows can.
// To intercept a nested Worker spawned from inside this worker we need
// to capture the Blob before it's anonymized by the URL API — same
// strategy as the top-level content script. Without this, sites that
// do 'new Worker(URL.createObjectURL(childBlob))' inside a worker
// would leak the real timezone in the grandchild, because we'd have
// no bytes to read without hitting a CSP-gated fetch path.
var __nestedTrackedBlobs = new Map();
(function() {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
  var OrigCreate = URL.createObjectURL.bind(URL);
  var OrigRevoke = URL.revokeObjectURL.bind(URL);
  var WeakRefCtor = typeof WeakRef === "function" ? WeakRef : null;
  var spoofedCreate = function createObjectURL(obj) {
    var url = OrigCreate(obj);
    try {
      if (typeof Blob !== "undefined" && obj instanceof Blob) {
        __nestedTrackedBlobs.set(
          url,
          WeakRefCtor
            ? new WeakRefCtor(obj)
            : { deref: (function(b){ return function(){ return b; }; })(obj) }
        );
      }
    } catch(e) { /* cross-realm instanceof edge cases */ }
    return url;
  };
  var spoofedRevoke = function revokeObjectURL(url) {
    __nestedTrackedBlobs.delete(url);
    return OrigRevoke(url);
  };
  if (typeof __register === "function") {
    __register(spoofedCreate, "createObjectURL");
    __register(spoofedRevoke, "revokeObjectURL");
  }
  try {
    Object.defineProperty(URL, "createObjectURL", {
      value: spoofedCreate, writable: true, configurable: true, enumerable: true
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      value: spoofedRevoke, writable: true, configurable: true, enumerable: true
    });
  } catch(e) { /* non-configurable host URL prototype — best-effort */ }
})();

function lookupNestedBlob(url) {
  var ref = __nestedTrackedBlobs.get(url);
  if (!ref) return null;
  var blob = ref.deref();
  if (!blob) { __nestedTrackedBlobs.delete(url); return null; }
  return blob;
}

// --- Nested Worker interception (inline-only) ---
//
// A child worker spawned from inside this blob-wrapped worker is given
// the same treatment: if it's inline (blob/data URL) we wrap it; if it's
// a URL-based worker we can't easily announce it to the background
// (we're running in worker context, no access to CustomEvent on window)
// so it passes through unpatched. On Firefox the background filter
// won't see it either because nested worker fetches don't always fire
// webRequest. This is a documented edge case — nested URL-based workers
// inside blob-wrapped workers leak on all engines.
(function() {
  if (typeof self.Worker === "undefined") return;
  var OrigW = self.Worker;
  var nestedCore = __SPOOF_CORE__;
  var nestedWrapperTemplate = __NESTED_WRAPPER_TEMPLATE__;

  function buildNestedPayload(originalUrl) {
    // Use callback form so $$, $&, etc. in the large code blobs
    // aren't interpreted as backreference sequences.
    var originalUrlJson = JSON.stringify(originalUrl);
    var coreJson = JSON.stringify(nestedCore);
    var wrapperJson = JSON.stringify(nestedWrapperTemplate);
    var wrapper = nestedWrapperTemplate
      .replace("__ORIGINAL_SCRIPT_URL__", function() { return originalUrlJson; })
      .replace("__SPOOF_CORE__", function() { return coreJson; })
      .replace("__NESTED_WRAPPER_TEMPLATE__", function() { return wrapperJson; });
    return "(function(){" + nestedCore + wrapper + "})();";
  }

  var spoofedNestedWorker = function Worker(url, opts) {
    if (opts && opts.type === "module") {
      return new OrigW(url, opts);
    }
    try {
      var urlStr = url instanceof URL ? url.href : String(url);
      if (urlStr.indexOf("blob:") === 0) {
        // Compose a new Blob from [payload, originalBlob] using the
        // worker-realm URL.createObjectURL tracker installed above.
        // No fetch, no XHR, no importScripts — strictly in-memory
        // concatenation, which no CSP directive gates.
        var origBlob = lookupNestedBlob(urlStr);
        if (!origBlob) return new OrigW(url, opts);
        var payload = buildNestedPayload(urlStr);
        var blob = new Blob([payload + "\\n", origBlob], { type: "application/javascript" });
        return new OrigW(URL.createObjectURL(blob), opts);
      }
      if (urlStr.indexOf("data:") === 0) {
        if (__gsSelfIsData) {
          // Inside a held data: worker the page's CSP may allow data: workers
          // and not blob: ones, so the nested worker stays on data:. Its base
          // is the page URL: self.location.href here is the whole composed
          // URL. If composing fails, it starts unpatched from its own URL.
          var composed = __gsComposeData(urlStr, buildNestedPayload(__gsScriptBase));
          return new OrigW(composed !== null ? composed : url, opts);
        }
        var commaIdx = urlStr.indexOf(",");
        var meta = urlStr.substring(5, commaIdx);
        var encoded = urlStr.substring(commaIdx + 1);
        var decoded = meta.indexOf(";base64") !== -1
          ? atob(encoded)
          : decodeURIComponent(encoded);
        var payload2 = buildNestedPayload(self.location.href);
        var newBlob = new Blob([payload2 + "\\n" + decoded], { type: "application/javascript" });
        return new OrigW(URL.createObjectURL(newBlob), opts);
      }
      // URL-based nested worker: pass through unpatched. We can't
      // announce from worker context to the background.
      return new OrigW(url, opts);
    } catch(e) {
      return new OrigW(url, opts);
    }
  };
  spoofedNestedWorker.prototype = OrigW.prototype;
  if (typeof __register === "function") __register(spoofedNestedWorker, "Worker");
  __installWorkerGlobal("Worker", spoofedNestedWorker);
})();
`;

/**
 * Build the full inline-worker payload by composing the spoofing core
 * with the wrapper. `originalScriptUrl` is baked into the wrapper so
 * relative `importScripts` calls inside the worker resolve correctly.
 *
 * Returns an empty string when spoofing is disabled or no timezone data
 * is available — the caller then falls back to an unpatched worker.
 */
function generateInlineWorkerPayload(originalScriptUrl        )         {
  // Either spoofed axis alone justifies patching the worker: a locale with no
  // spoofed location (hence no timezone) still has to reach worker scope, or the
  // worker would report the real language while the page realm reports the
  // spoofed one — an internal mismatch a page can read directly.
  if (!__state.spoofingEnabled || (!__state.timezoneData && !__state.localeData)) {
    return "";
  }

  // `buildWorkerSpoofCore` handles placeholder substitution with the callback
  // form of .replace(), so backreference patterns ($&, $$, $', $1-$9) inside
  // these large code blobs — or inside a user-supplied timezone id / locale tag
  // — are passed through literally. WORKER_WRAPPER needs the same treatment
  // below for the same reason.
  //
  // The worker gets this realm's getTimezoneOffset precision as a literal
  // rather than probing its own, so it can't disagree with the page. Nested
  // workers reuse this core and carry the same value. In Engine-level
  // Spoofing the engine's zone can change under the worker (an override that
  // lands after it starts), so it re-checks the real zone it caches.
  const core = buildWorkerSpoofCore(
    __state.timezoneData?.identifier ?? null,
    __state.localeData,
    nativeFractionalOffset,
    __state.engineTimezoneMode
  );
  const originalUrlJson = JSON.stringify(originalScriptUrl);
  const coreJson = JSON.stringify(core);
  const wrapperJson = JSON.stringify(WORKER_WRAPPER);
  const wrapper = WORKER_WRAPPER.replace("__ORIGINAL_SCRIPT_URL__", () => originalUrlJson)
    .replace("__SPOOF_CORE__", () => coreJson)
    .replace("__NESTED_WRAPPER_TEMPLATE__", () => wrapperJson);

  return `(function(){\n"use strict";\n${core}\n${wrapper}\n})();`;
}

// ── Inline URL helpers ───────────────────────────────────────────────

/**
 * Decode a `data:` URL into its source text. Returns null if the URL
 * doesn't look like a valid data URL.
 */
function decodeDataUrl(url        )                {
  const commaIndex = url.indexOf(",");
  if (commaIndex === -1) return null;
  const meta = url.substring(5, commaIndex);
  const encoded = url.substring(commaIndex + 1);
  if (meta.includes(";base64")) {
    try {
      return atob(encoded);
    } catch {
      return null;
    }
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/**
 * Create a blob URL whose contents are the spoofing payload followed
 * by the original inline source text.
 */
function createPatchedBlobUrl(source        , payload        )         {
  const combined = payload + "\n" + source;
  const blob = new Blob([combined], { type: "application/javascript" });
  return URL.createObjectURL(blob);
}

/**
 * Compose a new Blob URL whose contents are the spoofing payload
 * followed by the bytes of the original Blob. No network/XHR/fetch
 * round-trip — `new Blob([string, Blob])` concatenates in-process,
 * so no CSP directive applies. Returns null when we don't hold a
 * live reference to the original Blob (URL minted before our
 * override loaded, or already revoked/GC'd), in which case the
 * caller must fall through to an unpatched construction.
 */
function createInlinedBlobWorkerUrl(originalBlobUrl        , payload        )                {
  const originalBlob = lookupTrackedBlob(originalBlobUrl);
  if (!originalBlob) return null;
  try {
    const patchedBlob = new Blob([payload + "\n", originalBlob], {
      type: "application/javascript",
    });
    return URL.createObjectURL(patchedBlob);
  } catch (err) {
    logger.debug("[worker-patching] Blob composition failed:", err);
    return null;
  }
}

// ── Worker constructor wrapper ───────────────────────────────────────

/**
 * Install the `Worker`, `SharedWorker`, and `navigator.serviceWorker
 * .register` interceptions.
 *
 * On Firefox the background script's `webRequest.filterResponseData`
 * listener is the primary spoofing path for URL-based workers — all we
 * do here is announce the URL so the listener knows to patch that
 * response. On Chromium/Safari nothing listens on the background side
 * and URL-based workers run unpatched (documented limit).
 *
 * Inline (blob/data URL) workers get blob-wrapped on every engine. A
 * `blob:` worker's replacement is also `blob:`, so the site's CSP allows
 * it; a `data:` worker becomes `blob:`, which a CSP that allows `data:`
 * workers but not `blob:` ones refuses. Dedicated inline workers created
 * before settings arrive are held in a relay (`worker-relay.ts`) first.
 */
function installWorkerPatching()       {
  installBlobUrlTracking();
  if (OriginalWorker) {
    installWorkerRelay(generateInlineWorkerPayload);
    installWorkerOverride();
  }
  // 共享连接身份优先：内联 SharedWorker 原样执行，避免每次 Blob 包装破坏跨标签共享。
  // Chromium 无响应体过滤能力；不包装无收益的 ServiceWorker.register。
  logger.debug("[worker-patching] Worker constructor interception installed");
}

/**
 * Wrap `navigator.serviceWorker.register` so the script URL is
 * announced to the background's webRequest listener just before the
 * browser fetches it. Service workers require a stable URL the browser
 * manages, so we can't swap in a blob — we just tell the filter "this
 * next request is a service worker script, please prepend the payload."
 */
function installServiceWorkerAnnouncer()       {
  try {
    if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
    const container = navigator.serviceWorker;

    // Native `register` is a WebIDL operation that lives on
    // `ServiceWorkerContainer.prototype`, NOT as an own property of the
    // container instance. Installing our override on the instance (as this used
    // to) makes `Object.prototype.hasOwnProperty.call(navigator.serviceWorker,
    // "register")` return `true`, where a clean browser returns `false` — a
    // detectable tell on its own. Install on the prototype instead, mirroring
    // how the geolocation methods are installed on `Geolocation.prototype`.
    // Resolve the prototype via `getPrototypeOf` rather than the global
    // `ServiceWorkerContainer` so we don't depend on that name being exposed.
    const proto = Object.getPrototypeOf(container)                 ;
    if (!proto) return;
    const originalDescriptor = Object.getOwnPropertyDescriptor(proto, "register");
    if (!originalDescriptor || typeof originalDescriptor.value !== "function") return;
    const originalRegister = originalDescriptor.value                                      ;

    const wrappedRegister = function register(
                                   
      scriptURL              ,
      options                      
    )                                     {
      try {
        const announceUrl = resolveAnnounceableUrl(scriptURL);
        if (announceUrl) announceWorkerFetch(announceUrl);
      } catch (err) {
        logger.debug("[worker-patching] SW announce failed:", err);
      }

      return originalRegister.call(this, scriptURL, options);
    };

    // Method-shorthand wrap (see installBlobUrlTracking) so the installed
    // `register` has no own `prototype` / `[[Construct]]`, matching the native
    // WebIDL method shape. Descriptor flags are copied from the native
    // descriptor so the property shape on the prototype is unchanged.
    const finalRegister = stripConstruct(wrappedRegister);
    registerOverride(finalRegister, "register");
    disguiseAsNative(finalRegister, "register", 1);
    Object.defineProperty(proto, "register", {
      value: finalRegister,
      writable: originalDescriptor.writable ?? true,
      configurable: originalDescriptor.configurable ?? true,
      enumerable: originalDescriptor.enumerable ?? true,
    });
  } catch (err) {
    logger.warn("[worker-patching] installServiceWorkerAnnouncer failed:", err);
  }
}

function installWorkerOverride()       {
  if (!OriginalWorker) return;
  const RealWorker = OriginalWorker;

  const SpoofedWorker = function Worker(
                  
    scriptURL              ,
    options                
  )         {
    // Scrub injected frames from any native throw (e.g. String(Symbol) coercion
    // on the scriptURL, or a native constructor rejection) so the extension id
    // can't be read off the stack. Raw constructor — bypasses stripConstruct.
    try {
      seedFromBootstrap();
      const urlStr = scriptURL instanceof URL ? scriptURL.href : String(scriptURL);
      const isInline = urlStr.startsWith("blob:") || urlStr.startsWith("data:");

      // URL-based workers (http/https/relative): announce so Firefox's
      // webRequest filter patches the response, then pass through. Do
      // NOT rewrite to a blob — that would break `self.location` drift,
      // hit CSP worker-src restrictions, and make module imports fail.
      if (!isInline) {
        const announceUrl = resolveAnnounceableUrl(scriptURL);
        if (announceUrl) announceWorkerFetch(announceUrl);
        return new RealWorker(scriptURL, options);
      }

      // Module workers with inline URLs: blob-wrapping breaks relative
      // `import` resolution. Pass through unpatched. In practice module
      // workers with blob/data URLs are rare — bundlers ship module
      // workers as http URLs which hit the announce path above.
      if (options?.type === "module") {
        return new RealWorker(scriptURL, options);
      }

      // Inline classic workers created before settings are known: hold them
      // in a relay (worker-relay.ts) that starts the page's code with the
      // payload once settings arrive. Any null or throw falls through to
      // today's path below.
      if (relayApplies()) {
        try {
          const source = resolveRelaySource(urlStr);
          if (source) {
            const relayed = createRelayedWorker(RealWorker, scriptURL, source, options);
            if (relayed) return relayed;
          }
        } catch (err) {
          logger.debug("[worker-relay] relay path failed, falling back:", err);
        }
      }

      // Inline classic workers: wrap. A blob: worker's replacement is also
      // blob:, so a CSP that allowed the page's worker allows it. A data:
      // worker becomes blob:, which a CSP that allows data: workers but not
      // blob: ones refuses (a known gap, not fixed here).
      const payload = generateInlineWorkerPayload(window.location.href);
      if (!payload) return new RealWorker(scriptURL, options);

      try {
        if (urlStr.startsWith("blob:")) {
          const blobUrl = createInlinedBlobWorkerUrl(urlStr, payload);
          if (blobUrl) return new RealWorker(blobUrl, options);
          // Couldn't read the source (revoked, cross-origin, etc.) —
          // fall through to unpatched rather than re-injecting an
          // `importScripts(blob:)` bootstrap that would be blocked
          // under strict `script-src` CSPs.
          return new RealWorker(scriptURL, options);
        }

        // data: URL — decode inline, prepend payload, create fresh blob.
        const source = decodeDataUrl(urlStr);
        if (source !== null) {
          const patchedUrl = createPatchedBlobUrl(source, payload);
          return new RealWorker(patchedUrl, options);
        }
        // Couldn't decode — fall through to unpatched.
        return new RealWorker(scriptURL, options);
      } catch (err) {
        logger.debug("[worker-patching] inline Worker wrap failed, falling back:", err);
        return new RealWorker(scriptURL, options);
      }
    } catch (err) {
      stripExtensionFramesFromStack(err);
      throw err;
    }
  }                            ;

  SpoofedWorker.prototype = RealWorker.prototype;
  Object.defineProperty(SpoofedWorker, "prototype", {
    value: RealWorker.prototype,
    writable: false,
    configurable: false,
    enumerable: false,
  });

  registerOverride(SpoofedWorker                                              , "Worker");
  disguiseAsNative(SpoofedWorker                                              , "Worker", 1);

  Object.defineProperty(window, "Worker", {
    value: SpoofedWorker,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}

function installSharedWorkerOverride()       {
  if (!OriginalSharedWorker) return;
  const RealSharedWorker = OriginalSharedWorker;

  const SpoofedSharedWorker = function SharedWorker(
                  
    scriptURL              ,
    options                         
  )               {
    // Scrub injected frames from any native throw (see SpoofedWorker above).
    try {
      seedFromBootstrap();
      const opts                            =
        typeof options === "string" ? { name: options } : options;

      const urlStr = scriptURL instanceof URL ? scriptURL.href : String(scriptURL);
      const isInline = urlStr.startsWith("blob:") || urlStr.startsWith("data:");

      // URL-based: announce + pass through. Same rationale as Worker.
      if (!isInline) {
        const announceUrl = resolveAnnounceableUrl(scriptURL);
        if (announceUrl) announceWorkerFetch(announceUrl);
        return new RealSharedWorker(scriptURL, options);
      }

      if (opts?.type === "module") {
        return new RealSharedWorker(scriptURL, options);
      }

      const payload = generateInlineWorkerPayload(window.location.href);
      if (!payload) return new RealSharedWorker(scriptURL, options);

      try {
        if (urlStr.startsWith("blob:")) {
          const blobUrl = createInlinedBlobWorkerUrl(urlStr, payload);
          if (blobUrl) return new RealSharedWorker(blobUrl, options);
          return new RealSharedWorker(scriptURL, options);
        }
        const source = decodeDataUrl(urlStr);
        if (source !== null) {
          const patchedUrl = createPatchedBlobUrl(source, payload);
          return new RealSharedWorker(patchedUrl, options);
        }
        return new RealSharedWorker(scriptURL, options);
      } catch (err) {
        logger.debug("[worker-patching] inline SharedWorker wrap failed, falling back:", err);
        return new RealSharedWorker(scriptURL, options);
      }
    } catch (err) {
      stripExtensionFramesFromStack(err);
      throw err;
    }
  }                                  ;

  SpoofedSharedWorker.prototype = RealSharedWorker.prototype;
  Object.defineProperty(SpoofedSharedWorker, "prototype", {
    value: RealSharedWorker.prototype,
    writable: false,
    configurable: false,
    enumerable: false,
  });

  registerOverride(
    SpoofedSharedWorker                                              ,
    "SharedWorker"
  );
  disguiseAsNative(
    SpoofedSharedWorker                                              ,
    "SharedWorker",
    1
  );

  Object.defineProperty(window, "SharedWorker", {
    value: SpoofedSharedWorker,
    writable: true,
    configurable: true,
    enumerable: false,
  });
}


Object.defineProperty(exports,"installWorkerPatching",{enumerable:true,get:()=>installWorkerPatching});
},
"src/content/injected/worker-relay.ts":function(exports,require){
"use strict";
const {SETTINGS_WAIT_TIMEOUT}=require("src/content/injected/state.ts");
const __state=require("src/content/injected/state.ts");
const {onSettingsApplied}=require("src/content/injected/settings-listener.ts");
const {COMPOSE_DATA_SOURCE}=require("src/content/injected/worker-data-url.ts");
const {createLogger}=require("src/shared/utils/debug-logger.ts");

/**
 * Relay for dedicated inline workers created before settings arrive (#101).
 *
 * The worker payload bakes in the spoofed zone, which isn't known until the
 * content script's settings event lands (50-250 ms on cold page loads). A
 * `blob:` or `data:` worker that the page created before then used to start
 * unpatched and keep the real zone for life. `worker-patching.ts` now hands
 * such a worker to this module instead:
 *
 *   - The page gets a real `Worker`, built by the native constructor, whose
 *     script is a small relay (`RELAY_SOURCE`) loaded from the same scheme
 *     the page passed, so the page's CSP allows it exactly when it allows the
 *     page's own worker.
 *   - The first message (init, posted before the page holds the worker) gives
 *     the relay the page's source and this document's key.
 *   - When settings arrive, the go message (an object with an own property
 *     named by the key) carries the payload. The relay starts the page's code
 *     in a nested worker with the payload in front and forwards messages both
 *     ways. Page messages posted in between are queued in order.
 *   - If settings never arrive, the give-up timer starts the held workers
 *     unpatched after `SETTINGS_WAIT_TIMEOUT`, and the relay's own timeout
 *     does the same 500 ms later if a go message was lost.
 *
 * Pages that use Trusted Types or have shared memory keep today's behavior,
 * and so does `SharedWorker`. On Firefox, early workers past the first
 * `FIREFOX_HELD_WORKER_CAP` in a document do too. Every failure leaves the page with a working,
 * unpatched worker or the error its own worker would have produced.
 *
 * The page side runs after page scripts may have replaced intrinsics, so
 * everything it calls is captured here at module evaluation, before any page
 * script runs: no `MessageChannel`, no transfer list, no array method.
 */





const logger = createLogger("INJ");

// ── Types ────────────────────────────────────────────────────────────

/** The page's inline source: the tracked `Blob` for `blob:`, the URL for `data:`. */
                                                                                       

/** First in-band message; the relay identifies it by position. */
                                                                                                    

/** Flush message; identified by an own property named RELAY_KEY (value 1). */
                                                                             

/** Null-prototype record held until the flush. */
                        
                 
                  
 

                                                              
                                          
                                                                      
                                            
                                               

/** The Trusted Types members read here; TypeScript's DOM lib doesn't declare them. */
                                 
                        
 

// ── Natives, captured at module evaluation ───────────────────────────

/* eslint-disable @typescript-eslint/unbound-method */
const OriginalBlob                     = typeof Blob === "function" ? Blob : null;
const NativeURL                    = typeof URL === "function" ? URL : null;
const nativeCreateObjectURL                           =
  NativeURL && typeof NativeURL.createObjectURL === "function" ? NativeURL.createObjectURL : null;
const workerProto                                                        =
  typeof Worker === "function" && Worker.prototype
    ? (Worker.prototype                                                  )
    : null;
const nativeWorkerPostMessage                       =
  workerProto && typeof workerProto.postMessage === "function"
    ? (workerProto.postMessage                 )
    : null;
const nativeWorkerTerminate                     =
  workerProto && typeof workerProto.terminate === "function"
    ? (workerProto.terminate               )
    : null;
const reflectApply                              =
  typeof Reflect === "object" && typeof Reflect.apply === "function" ? Reflect.apply : null;
const objectCreate                                   =
  typeof Object.create === "function" ? Object.create : null;
const nativeSetTimeout                      = typeof setTimeout === "function" ? setTimeout : null;
const nativeClearTimeout                        =
  typeof clearTimeout === "function" ? (clearTimeout                             ) : null;

// Trusted Types: the factory and the two members the per-construction check reads.
const ttFactory                = (() => {
  const tt = (globalThis                              ).trustedTypes;
  return typeof tt === "object" && tt !== null ? tt : null;
})();
const ttProto = ttFactory
  ? (Object.getPrototypeOf(ttFactory)                                )
  : null;
const nativeIsScriptURL                                       =
  ttProto && typeof ttProto.isScriptURL === "function"
    ? (ttProto.isScriptURL                               )
    : null;
const nativeDefaultPolicyGet                         = ttProto
  ? ((Object.getOwnPropertyDescriptor(ttProto, "defaultPolicy")?.get   
                                 ) ?? null)
  : null;
/* eslint-enable @typescript-eslint/unbound-method */

/**
 * True on a page that can busy-wait on its main thread for a worker to write
 * to a `SharedArrayBuffer`. A held worker's code can't start until the page's
 * main thread runs the flush, and in WebKit and Firefox the relay's child
 * can't start while that thread is blocked either, so such a page would hang
 * where a native worker answers at once. These pages keep today's behavior.
 *
 * `crossOriginIsolated` is fixed when the document is created, so one read is
 * exact. Without isolation every engine hides `SharedArrayBuffer`; the second
 * term only matters where a browser policy exposes it anyway.
 *
 * Coupling: geospoof.com/verify sends COOP but no COEP, so it isn't isolated
 * and isn't skipped. If `geospoof-site` adds COEP, /verify's early workers fall
 * back to today's behavior and #101 can return on Safari while the Chrome
 * /verify run still passes (its probes run after settings). Nothing checks this.
 */
const pageHasSharedMemory          = (() => {
  try {
    return (
      (typeof crossOriginIsolated === "boolean" && crossOriginIsolated) ||
      typeof SharedArrayBuffer === "function"
    );
  } catch {
    return true;
  }
})();

/**
 * Per-document key that marks the go message. Generated before any page
 * script (the same reasoning as `safe-random.ts`), never part of
 * `RELAY_SOURCE` or a relay URL; the relay learns it from the init message.
 * Null if `crypto.getRandomValues` is missing, which turns the relay off.
 */
const RELAY_KEY                = (() => {
  try {
    const c = globalThis.crypto;
    if (!c || typeof c.getRandomValues !== "function") return null;
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    const HEX = "0123456789abcdef";
    let key = "";
    for (let i = 0; i < bytes.length; i++) {
      key += HEX.charAt(bytes[i] >> 4) + HEX.charAt(bytes[i] & 15);
    }
    return key;
  } catch {
    return null;
  }
})();

// ── The relay (worker side) ──────────────────────────────────────────

/** The relay starts its child unpatched if no go message arrives in this time. */
const SELF_TIMEOUT = SETTINGS_WAIT_TIMEOUT + 500;

/**
 * `Object.prototype.toString` tags of transferables the relay can't transfer a
 * second time. A message carrying one is dropped (it can't be delivered).
 * Empty unless a real-browser run shows such a type.
 */
const TRANSFER_ONCE                    = [];

/**
 * ES5 source of the relay worker. It runs in a worker no page code shares, so
 * its intrinsics are clean. It uses `self`, `Worker`, `URL`, `Blob`,
 * `setTimeout`, `clearTimeout`, `ErrorEvent`, `structuredClone`, `atob`, and
 * `console` (debug only), and keeps nothing on `self`.
 *
 * Errors: the child's runtime errors are `ErrorEvent`s that the engine
 * re-reports on the page's `Worker` when nobody cancels them, so the relay
 * never calls `preventDefault`. A child failure that isn't an `ErrorEvent`
 * (a load failure, a parse failure in WebKit and Firefox) isn't propagated,
 * so `surface()` throws from a timer instead; that is the only intended
 * throw. Every other listener and timer body is wrapped in `try/catch`.
 */
const RELAY_SOURCE = `(function () {
  "use strict";
  var SELF_TIMEOUT = ${SELF_TIMEOUT};
  var TRANSFER_ONCE = ${JSON.stringify(TRANSFER_ONCE)};
  var TRANSFERABLE = {
    "[object ArrayBuffer]": 1,
    "[object MessagePort]": 1,
    "[object ImageBitmap]": 1,
    "[object OffscreenCanvas]": 1,
    "[object ReadableStream]": 1,
    "[object WritableStream]": 1,
    "[object TransformStream]": 1,
    "[object VideoFrame]": 1,
    "[object AudioData]": 1,
    "[object RTCDataChannel]": 1,
    "[object MediaSourceHandle]": 1,
    "[object MediaStreamTrack]": 1,
    "[object WebTransportReceiveStream]": 1,
    "[object WebTransportSendStream]": 1
  };
  var toStr = Object.prototype.toString;
  var hasOwn = Object.prototype.hasOwnProperty;
  var inited = false, key = null, src = null, child = null, started = false;
  var queue = [], timer = 0, debug = false;
${COMPOSE_DATA_SOURCE}
  function note(what, e) {
    if (debug) {
      try { console.debug("[relay] " + what, e); } catch (x) {}
    }
  }

  function surface() {
    // The only intended throw. Uncaught in the relay, so the page's Worker
    // gets an ErrorEvent, as for a worker script that failed to load.
    setTimeout(function () {
      throw new Error("Worker script failed to load");
    }, 0);
  }

  // Transfer list for one message: its ports plus every transferable found by
  // an iterative walk (explicit stack, visited set). Object.values costs
  // O(values present), so sparse arrays stay cheap. With probe set, a leaf
  // that structuredClone rejects is added too (it arrived by transfer).
  function collect(data, ports, probe) {
    var list = [], stack = [], seen = new Set(), once = null;
    function visit(v) {
      if (v !== null && (typeof v === "object" || typeof v === "function") && !seen.has(v)) {
        seen.add(v);
        stack.push(v);
      }
    }
    if (ports) {
      for (var i = 0; i < ports.length; i++) visit(ports[i]);
    }
    visit(data);
    while (stack.length > 0) {
      var v = stack.pop();
      var tag = toStr.call(v);
      if (TRANSFER_ONCE.indexOf(tag) !== -1) {
        once = tag;
        break;
      }
      if (hasOwn.call(TRANSFERABLE, tag)) {
        list.push(v);
        continue;
      }
      if (tag === "[object SharedArrayBuffer]") continue;
      if (ArrayBuffer.isView(v)) {
        if (toStr.call(v.buffer) === "[object ArrayBuffer]") visit(v.buffer);
        continue;
      }
      if (Array.isArray(v) || tag === "[object Object]") {
        var values = Object.values(v);
        for (var j = 0; j < values.length; j++) visit(values[j]);
        continue;
      }
      if (tag === "[object Map]") {
        v.forEach(function (value, k) { visit(k); visit(value); });
        continue;
      }
      if (tag === "[object Set]") {
        v.forEach(function (value) { visit(value); });
        continue;
      }
      if (probe) {
        try { structuredClone(v); } catch (x) { list.push(v); }
      }
    }
    return { list: list, once: once };
  }

  function forward(target, data, ports) {
    var walked = null;
    try {
      walked = collect(data, ports, false);
    } catch (e) {
      note("transfer walk failed, posting with ports only", e);
    }
    if (walked === null) {
      try { target.postMessage(data, ports || []); } catch (e) { note("message dropped", e); }
      return;
    }
    if (walked.once !== null) {
      note("message dropped: " + walked.once + " can't be transferred twice");
      return;
    }
    try {
      target.postMessage(data, walked.list);
      return;
    } catch (e) {
      if (!(e && e.name === "DataCloneError") || typeof structuredClone !== "function") {
        note("message dropped", e);
        return;
      }
    }
    try {
      target.postMessage(data, collect(data, ports, true).list);
    } catch (e) {
      note("message dropped after retry", e);
    }
  }

  function childUrl(payload) {
    if (src.kind === "blob") {
      return URL.createObjectURL(
        payload
          ? new Blob([payload + "\\n", src.blob], { type: "application/javascript" })
          : src.blob
      );
    }
    if (payload) {
      var composed = __gsComposeData(src.url, payload);
      if (composed !== null) return composed;
      note("payload not composed into the data: URL, starting unpatched");
    }
    return src.url;
  }

  function launch(payload) {
    try {
      child = new Worker(childUrl(payload), { name: self.name });
      return true;
    } catch (e) {
      child = null;
      note("child construction failed", e);
      return false;
    }
  }

  function start(payload) {
    if (started) return;
    started = true;
    clearTimeout(timer);
    if (!src || (!launch(payload) && !(payload && launch("")))) {
      surface();
      queue = null;
      src = null;
      return;
    }
    child.addEventListener("message", function (e) {
      try {
        forward(self, e.data, e.ports);
      } catch (x) {
        note("forward to page failed", x);
      }
    });
    child.addEventListener("error", function (e) {
      try {
        if (typeof ErrorEvent === "function" && e instanceof ErrorEvent) return;
        surface();
      } catch (x) {
        note("error listener failed", x);
      }
    });
    for (var i = 0; i < queue.length; i++) {
      try {
        forward(child, queue[i].data, queue[i].ports);
      } catch (x) {
        note("forward of a queued message failed", x);
      }
    }
    queue = null;
    src = null;
  }

  self.addEventListener("message", function (e) {
    try {
      var d = e.data;
      if (!inited) {
        // init: always first, posted before the page held the worker. inited
        // is set before reading it, so a malformed init can't turn the next
        // page message into the init.
        inited = true;
        if (d !== null && typeof d === "object" && typeof d.k === "string") {
          key = d.k;
          src = d;
        }
        timer = setTimeout(function () {
          try {
            start("");
          } catch (x) {
            note("self-timeout start failed", x);
          }
        }, SELF_TIMEOUT);
        return;
      }
      if (key !== null && d !== null && typeof d === "object" && hasOwn.call(d, key)) {
        debug = d.debug === true;
        start(typeof d.payload === "string" ? d.payload : "");
        return;
      }
      if (child) forward(child, d, e.ports);
      else if (queue) queue.push({ data: d, ports: e.ports });
      // else the start failed: drop, as messages to a worker that failed to load vanish
    } catch (x) {
      note("message handler failed", x);
    }
  });
})();
`;

/** Relay URL for `data:` sources. Never touches `URL.createObjectURL`. */
const DATA_RELAY_URL                =
  typeof encodeURIComponent === "function"
    ? "data:application/javascript," + encodeURIComponent(RELAY_SOURCE)
    : null;

// ── Page side ────────────────────────────────────────────────────────

/** Blob relay URL, minted once per document by installWorkerRelay. Never revoked. */
let blobRelayUrl                = null;

/** Builds the payload for a base URL (generateInlineWorkerPayload). */
let payloadBuilder                                       = null;

const pending = Object.create(null)                                ;
let pendingCount = 0;
let giveUpTimer          = null;

/** Per-document latch: settings didn't arrive in time, so later early workers aren't held. */
let relayGaveUp = false;

/**
 * Most early workers held per document on Firefox. A held worker's code runs
 * in a nested worker, and Firefox 159 sometimes never starts a nested worker
 * when many start at once, with no error event (without GeoSpoof: 3 of 750 at
 * 30 simultaneous starts, none of 250 at 10). Workers past the cap take
 * today's path and start unpatched, as top-level workers, which always start.
 * Chrome and WebKit showed no such failure, so they're uncapped.
 */
const FIREFOX_HELD_WORKER_CAP = 8;
const heldWorkerCap         = __FIREFOX__ ? FIREFOX_HELD_WORKER_CAP : Infinity;

/** Workers held in this document so far. Never reset. */
let heldCount = 0;

/** True when the page passed a TrustedScriptURL or has a default policy. */
function pageUsesTrustedTypes(scriptURL         )          {
  if (!ttFactory) return false;
  try {
    if (
      nativeIsScriptURL &&
      reflectApply &&
      reflectApply(nativeIsScriptURL, ttFactory, [scriptURL]) === true
    ) {
      return true;
    }
    return (
      nativeDefaultPolicyGet !== null &&
      reflectApply !== null &&
      reflectApply(nativeDefaultPolicyGet, ttFactory, []) !== null
    );
  } catch {
    return true;
  }
}

/**
 * Whether a dedicated inline classic worker created now should be held: no
 * settings yet, the give-up latch isn't set, the payload isn't already
 * known, and the document is under the held-worker cap (Firefox only).
 * Before the settings event, only the Firefox bootstrap seed can set the
 * state in the third term, and a seed's values are safe to bake into a
 * worker, so those pages keep the direct, patched path.
 */
function relayApplies()          {
  return (
    !__state.settingsReceived &&
    !relayGaveUp &&
    !(__state.spoofingEnabled && (__state.timezoneData !== null || __state.localeData !== null)) &&
    heldCount < heldWorkerCap
  );
}

/**
 * Construct a held worker: a native `Worker` running the relay, with the init
 * message posted and the worker recorded for the flush. Returns null (the
 * caller takes today's path) when the relay can't be used here or anything
 * fails; a relay that was already constructed is terminated first, so the
 * page never ends up with two workers.
 */
function createRelayedWorker(
  RealWorker               ,
  scriptURL         ,
  source             ,
  options                           
)                {
  if (
    !nativeWorkerPostMessage ||
    !nativeWorkerTerminate ||
    !reflectApply ||
    !nativeSetTimeout ||
    !nativeClearTimeout ||
    !objectCreate ||
    RELAY_KEY === null ||
    pageHasSharedMemory ||
    pageUsesTrustedTypes(scriptURL)
  ) {
    return null;
  }
  const relayUrl = source.kind === "blob" ? blobRelayUrl : DATA_RELAY_URL;
  if (relayUrl === null) return null;

  let r        ;
  try {
    r = new RealWorker(relayUrl, options);
  } catch (err) {
    logger.debug("[worker-relay] relay construction failed, falling back:", err);
    return null;
  }

  let stored = false;
  try {
    const init            =
      source.kind === "blob"
        ? { k: RELAY_KEY, kind: "blob", blob: source.blob }
        : { k: RELAY_KEY, kind: "data", url: source.url };
    reflectApply(nativeWorkerPostMessage, r, [init]);

    const entry = objectCreate(null)                ;
    entry.worker = r;
    // Captured now, so a pushState before the flush doesn't move the
    // importScripts base.
    entry.baseUrl = window.location.href;
    pending[pendingCount++] = entry;
    stored = true;

    if (pendingCount === 1) {
      giveUpTimer = reflectApply(nativeSetTimeout, window, [giveUp, SETTINGS_WAIT_TIMEOUT]);
    }
  } catch (err) {
    if (stored) {
      pendingCount--;
      delete pending[pendingCount];
    }
    try {
      reflectApply(nativeWorkerTerminate, r, []);
    } catch {
      /* the relay may already be unusable */
    }
    logger.debug("[worker-relay] relay setup failed, falling back:", err);
    return null;
  }
  heldCount++;
  return r;
}

/** Give-up timer: settings didn't arrive in time. */
function giveUp()       {
  giveUpTimer = null;
  relayGaveUp = true;
  logger.warn(
    `inline worker started unpatched: settings did not arrive within ${SETTINGS_WAIT_TIMEOUT} ms`
  );
  flush(false);
}

/**
 * Post the go message to every held worker. With `allowPayload`, each gets
 * the payload for its construction-time base URL (built once per distinct
 * base); otherwise, or when the builder returns "" (protection off, nothing
 * to spoof), the worker starts unpatched.
 */
function flush(allowPayload         )       {
  if (giveUpTimer !== null) {
    try {
      if (reflectApply && nativeClearTimeout) {
        reflectApply(nativeClearTimeout, window, [giveUpTimer]);
      }
    } catch (err) {
      logger.debug("[worker-relay] clearing the give-up timer failed:", err);
    }
    giveUpTimer = null;
  }
  if (pendingCount === 0 || !objectCreate || !reflectApply || !nativeWorkerPostMessage) {
    return;
  }
  const key = RELAY_KEY          ;
  const payloads = objectCreate(null)                          ;
  const debug = __state.debugEnabled;
  for (let i = 0; i < pendingCount; i++) {
    const entry = pending[i];
    delete pending[i];
    let payload = "";
    if (allowPayload && payloadBuilder) {
      const base = entry.baseUrl;
      let built = payloads[base];
      if (built === undefined) {
        try {
          built = payloadBuilder(base);
        } catch (err) {
          logger.debug("[worker-relay] payload build failed, starting unpatched:", err);
          built = "";
        }
        payloads[base] = built;
      }
      payload = built;
    }
    const go          = { [key]: 1, payload, debug };
    try {
      reflectApply(nativeWorkerPostMessage, entry.worker, [go]);
    } catch (err) {
      logger.debug("[worker-relay] go message failed to post:", err);
    }
  }
  pendingCount = 0;
}

/**
 * Mint the blob relay URL and register the flush. Called once, from
 * `installWorkerPatching`, before any page script. Minted now rather than at
 * the first worker because the `Blob` constructor reads its parts array with
 * the array iterator, which a page script could patch to read `RELAY_SOURCE`.
 * Minted with the captured natives, so it isn't tracked and a page that wraps
 * `URL.createObjectURL` never sees it.
 */
function installWorkerRelay(buildPayload                             )       {
  payloadBuilder = buildPayload;
  if (OriginalBlob && NativeURL && nativeCreateObjectURL && reflectApply) {
    try {
      blobRelayUrl = reflectApply(nativeCreateObjectURL, NativeURL, [
        new OriginalBlob([RELAY_SOURCE], { type: "application/javascript" }),
      ]);
    } catch (err) {
      blobRelayUrl = null;
      logger.debug("[worker-relay] blob relay URL could not be minted:", err);
    }
  }
  onSettingsApplied(() => flush(true));
}


Object.defineProperty(exports,"RELAY_SOURCE",{enumerable:true,get:()=>RELAY_SOURCE});
Object.defineProperty(exports,"DATA_RELAY_URL",{enumerable:true,get:()=>DATA_RELAY_URL});
Object.defineProperty(exports,"FIREFOX_HELD_WORKER_CAP",{enumerable:true,get:()=>FIREFOX_HELD_WORKER_CAP});
Object.defineProperty(exports,"relayApplies",{enumerable:true,get:()=>relayApplies});
Object.defineProperty(exports,"createRelayedWorker",{enumerable:true,get:()=>createRelayedWorker});
Object.defineProperty(exports,"installWorkerRelay",{enumerable:true,get:()=>installWorkerRelay});
},
"src/content/injected/worker-data-url.ts":function(exports,require){
"use strict";

/**
 * Composing a patched `data:` worker URL from a page's `data:` URL.
 *
 * Two places build one: the worker relay (`worker-relay.ts`), when it starts
 * a held `data:` worker's code with the payload, and the nested-worker
 * wrapper (`WORKER_WRAPPER` in `worker-patching.ts`), when a held `data:`
 * worker creates a nested `data:` worker. Both run in worker scope, so the
 * logic lives once, here, as ES5 source that each of them interpolates.
 *
 * Keeping the worker on `data:` matters because a page's CSP can allow
 * `data:` workers and refuse `blob:` ones; a `data:` replacement loads exactly
 * when the page's own URL would.
 */

/**
 * Longest composed URL, measured after URL parsing, that the composer returns.
 * Chrome refuses worker URLs longer than about 2 MiB once parsed (a raw
 * non-ASCII character becomes `%XX` per UTF-8 byte), and Chrome is the
 * binding engine, so one limit applies on every engine.
 */
const MAX_DATA_URL = 2_000_000;

/**
 * ES5 source defining `function __gsComposeData(url, payload)`, which returns
 * a `data:` URL that runs `payload`, a newline, and then the page's source, or
 * `null` when it can't (no comma, invalid base64, or a parsed URL longer than
 * {@link MAX_DATA_URL}). The caller then starts the worker from the page's own
 * URL, unpatched.
 *
 * - The payload is percent-encoded under `application/javascript`. Classic
 *   worker scripts are always decoded as UTF-8, so the page's MIME type and
 *   charset don't need to be kept.
 * - A non-base64 body is appended verbatim, so the browser percent-decodes it
 *   exactly as it would have decoded the page's URL (lone `%`, raw characters,
 *   a trailing `#fragment`).
 * - A base64 body is decoded the way the fetch `data:` URL processor does
 *   (fragment dropped, `%XX` decoded, forgiving base64 via `atob`) and its
 *   bytes are re-emitted as themselves, except bytes below 0x21, `#`, `%` and
 *   bytes from 0x7F up, which become `%XX`. Bytes are collected in chunks
 *   joined once, so the cost stays linear in every engine.
 *
 * It uses only `URL`, `atob`, `encodeURIComponent`, and language built-ins,
 * and contains none of the `WORKER_WRAPPER` placeholder names, because it is
 * interpolated into that wrapper ahead of their code positions.
 */
const COMPOSE_DATA_SOURCE = `
function __gsComposeData(url, payload) {
  var comma = url.indexOf(",");
  if (comma === -1) return null;
  var meta = url.substring(5, comma);
  var body = url.substring(comma + 1);
  var result = "data:application/javascript," + encodeURIComponent(payload + "\\n");
  if (!/;\\s*base64\\s*$/i.test(meta)) {
    result += body;
  } else {
    var hash = body.indexOf("#");
    if (hash !== -1) body = body.substring(0, hash);
    body = body.replace(/%([0-9A-Fa-f]{2})/g, function (m, hex) {
      return String.fromCharCode(parseInt(hex, 16));
    });
    var bytes;
    try {
      bytes = atob(body);
    } catch (e) {
      return null;
    }
    var HEX = "0123456789ABCDEF";
    var chunks = [];
    var chunk = "";
    for (var i = 0; i < bytes.length; i++) {
      var c = bytes.charCodeAt(i);
      if (c < 0x21 || c === 0x23 || c === 0x25 || c >= 0x7f) {
        chunk += "%" + HEX.charAt(c >> 4) + HEX.charAt(c & 15);
      } else {
        chunk += bytes.charAt(i);
      }
      if (chunk.length >= 8192) {
        chunks[chunks.length] = chunk;
        chunk = "";
      }
    }
    chunks[chunks.length] = chunk;
    result += chunks.join("");
  }
  var n;
  try {
    n = new URL(result).href.length;
  } catch (e) {
    n = Infinity;
  }
  return n > ${MAX_DATA_URL} ? null : result;
}
`;


Object.defineProperty(exports,"MAX_DATA_URL",{enumerable:true,get:()=>MAX_DATA_URL});
Object.defineProperty(exports,"COMPOSE_DATA_SOURCE",{enumerable:true,get:()=>COMPOSE_DATA_SOURCE});
},
"src/shared/native-offset-precision.ts":function(exports,require){
"use strict";

/**
 * Does this browser's native `Date.prototype.getTimezoneOffset()` keep the
 * seconds of a pre-standard-time (local mean time) offset, or drop them?
 *
 * Before a zone adopted standard time its offset was local mean time, which has
 * seconds (Asia/Tokyo +9:18:59, America/Los_Angeles -7:52:58). Engines disagree
 * on what `getTimezoneOffset` returns for such dates:
 *
 *   - SpiderMonkey (Firefox) returns the exact fraction: 1879 Tokyo -558.9833…
 *   - V8 before Chrome 156 truncated it toward zero: -558. Chrome 156 changed
 *     this (v8/v8@646e0b7 "[date] Do not truncate getTimezoneOffset() to whole
 *     minutes", crbug.com/40814804, first in 156.0.8078.0) and now returns the
 *     fraction like SpiderMonkey.
 *   - JavaScriptCore (Safari) truncates toward zero (`utcOffsetInMinute` is an
 *     int32 in DatePrototype.cpp).
 *
 * In all three, the local getters (`getHours` … `getSeconds`) and the
 * `toString` offset are unaffected: the getters always apply the full offset,
 * and `toString` always prints whole minutes truncated toward zero.
 *
 * The override has to answer the way the host engine does, or the page sees
 * `getTimezoneOffset` disagree with every other method (arkenfox TZP's
 * `[offsets] timezone` row reads "mixed"). Engine identity can't tell Chrome 155
 * from Chrome 156, so this module decides from behavior.
 *
 * **The probe.** At {@link OFFSET_PROBE_EPOCH_MS} (1800-01-01 12:00 UTC) every
 * zone is still on local mean time. The probe compares the engine's own native
 * `getTimezoneOffset` with the offset implied by its own native local getters,
 * in the real system zone. Both read the same internal LocalTime(t), so no Intl
 * formatting is involved. If the getters show seconds, `getTimezoneOffset` either
 * keeps them (fractional) or drops them (truncated).
 *
 * **Inconclusive real zones.** The probe can only see the real zone. With ICU 77,
 * 43 of 428 zone ids have no seconds at the probe instant, nor at any January or
 * July instant from 1800 to 2000: UTC and Etc/*, zones whose history starts at
 * offset 0, and whole-minute local-mean-time zones such as Europe/Warsaw (+1:24)
 * and Asia/Taipei (+8:06). No other in-realm surface reveals the precision there, so
 * the fallback reproduces what each engine is known to do: SpiderMonkey
 * fractional, JavaScriptCore truncated, V8 by the `Chrome/N` major in the user
 * agent (156 and later fractional, 155 and earlier truncated, no token
 * fractional because that is current Chromium). A user agent claiming another
 * Chrome major, or a Chromium build running on a non-V8 engine, gets the user
 * agent's answer.
 *
 * Pure: every native is passed in, nothing is cached, logged or written to any
 * global. The injected script runs it once in `state.ts` against the natives
 * it captured before installing any override; the Firefox background runs it on
 * its own realm for the workers it patches at the network layer.
 */

/** `Date.UTC(1800, 0, 1, 12)`: before every zone's first transition away from local mean time. */
const OFFSET_PROBE_EPOCH_MS = -5364619200000;

/**
 * First Chromium major whose V8 keeps the fraction in `getTimezoneOffset`
 * (v8/v8@646e0b7, crbug.com/40814804; earliest build 156.0.8078.0).
 */
const FIRST_FRACTIONAL_CHROMIUM = 156;

                                                                             

                                                                    

/** The native Date surface the probe reads. Methods are unbound and called with `.call`. */
                                    
                        
                                            
                                      
                                   
                                  
                                   
                                     
                                     
                                          
 

/**
 * Compare the native `getTimezoneOffset` with the native local getters at
 * `epochMs`, in the real system zone.
 *
 * Returns "inconclusive" when the real zone has no seconds at that instant,
 * when anything throws or is not finite, and when `getTimezoneOffset` matches
 * neither the exact nor the truncated value (an engine that rounds, say).
 */
function probeNativeOffsetPrecision(
  n                   ,
  epochMs         = OFFSET_PROBE_EPOCH_MS
)                     {
  try {
    const d = new n.Date(epochMs);
    const gto = n.getTimezoneOffset.call(d);
    const localAsUtc = n.Date.UTC(
      n.getFullYear.call(d),
      n.getMonth.call(d),
      n.getDate.call(d),
      n.getHours.call(d),
      n.getMinutes.call(d),
      n.getSeconds.call(d),
      n.getMilliseconds.call(d)
    );
    if (!Number.isFinite(gto) || !Number.isFinite(localAsUtc)) return "inconclusive";
    // Positive = west of UTC, the getTimezoneOffset sign convention.
    const westMs = epochMs - localAsUtc;
    if (westMs % 60000 === 0) return "inconclusive";
    // gto * 60000 is not always an exact integer for a fractional gto, but it
    // always rounds back to the millisecond offset it was divided from.
    if (Math.round(gto * 60000) === westMs) return "fractional";
    if (gto === Math.trunc(westMs / 60000)) return "truncated";
    return "inconclusive";
  } catch {
    return "inconclusive";
  }
}

/** The Chromium major from a `Chrome/N.` token (also matches `HeadlessChrome/N.`), or null. */
function chromiumMajorFromUserAgent(ua         )                {
  if (typeof ua !== "string") return null;
  const m = /Chrome\/(\d+)\./.exec(ua);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * What the engine is known to do when the probe can't tell. `readUserAgent` is
 * only called for V8; a reader that throws counts as "no token".
 */
function fallbackFractionalOffset(
  engine              ,
  readUserAgent                          
)          {
  if (engine === "spidermonkey") return true;
  if (engine === "javascriptcore") return false;
  let ua                    ;
  try {
    ua = readUserAgent();
  } catch {
    ua = undefined;
  }
  const major = chromiumMajorFromUserAgent(ua);
  return major === null ? true : major >= FIRST_FRACTIONAL_CHROMIUM;
}

/**
 * True when `getTimezoneOffset` should keep the fraction for this engine: the
 * probe's answer when it has one, otherwise the per-engine fallback.
 */
function decideNativeFractionalOffset(
  n                   ,
  engine              ,
  readUserAgent                          
)          {
  const verdict = probeNativeOffsetPrecision(n);
  if (verdict === "fractional") return true;
  if (verdict === "truncated") return false;
  return fallbackFractionalOffset(engine, readUserAgent);
}

/** The engine family this bundle was built for (Vite `define`). */
function engineFamilyFromBuild()               {
  if (__FIREFOX__) return "spidermonkey";
  if (__SAFARI__) return "javascriptcore";
  return "v8";
}

/** Read the probe's surface off a realm's `Date`. Call before any override is installed on it. */
function nativeDateSurfaceOf(D                 )                    {
  /* eslint-disable @typescript-eslint/unbound-method -- re-bound with .call by the probe */
  return {
    Date: D,
    getTimezoneOffset: D.prototype.getTimezoneOffset,
    getFullYear: D.prototype.getFullYear,
    getMonth: D.prototype.getMonth,
    getDate: D.prototype.getDate,
    getHours: D.prototype.getHours,
    getMinutes: D.prototype.getMinutes,
    getSeconds: D.prototype.getSeconds,
    getMilliseconds: D.prototype.getMilliseconds,
  };
  /* eslint-enable @typescript-eslint/unbound-method */
}


Object.defineProperty(exports,"OFFSET_PROBE_EPOCH_MS",{enumerable:true,get:()=>OFFSET_PROBE_EPOCH_MS});
Object.defineProperty(exports,"FIRST_FRACTIONAL_CHROMIUM",{enumerable:true,get:()=>FIRST_FRACTIONAL_CHROMIUM});
Object.defineProperty(exports,"probeNativeOffsetPrecision",{enumerable:true,get:()=>probeNativeOffsetPrecision});
Object.defineProperty(exports,"chromiumMajorFromUserAgent",{enumerable:true,get:()=>chromiumMajorFromUserAgent});
Object.defineProperty(exports,"fallbackFractionalOffset",{enumerable:true,get:()=>fallbackFractionalOffset});
Object.defineProperty(exports,"decideNativeFractionalOffset",{enumerable:true,get:()=>decideNativeFractionalOffset});
Object.defineProperty(exports,"engineFamilyFromBuild",{enumerable:true,get:()=>engineFamilyFromBuild});
Object.defineProperty(exports,"nativeDateSurfaceOf",{enumerable:true,get:()=>nativeDateSurfaceOf});
},
"src/shared/worker-payload.ts":function(exports,require){
"use strict";

/**
 * Shared Worker timezone- and locale-spoofing payload.
 *
 * This module is consumed by both:
 *
 *   1. `src/content/injected/worker-patching.ts` — the content-script
 *      Worker constructor wrapper that handles classic, blob-URL, and
 *      data-URL workers by prepending the payload at construction time.
 *   2. `src/background/worker-request-filter.ts` — the Firefox-only
 *      `webRequest.filterResponseData` listener that prepends the
 *      payload to module-worker and service-worker script responses
 *      at the network layer.
 *
 * By sharing the exact same spoofing core between the two paths we
 * guarantee that a worker caught by either path sees identical
 * override behaviour — no drift between the content-script and
 * background versions.
 *
 * The core uses `var` and ES5-compatible syntax throughout so it
 * works in both classic workers (non-strict-by-default) and module
 * workers (strict-by-default) without transformation. The surrounding
 * IIFE handles the "use strict" difference by not relying on any
 * non-strict-mode behaviours.
 */

                                                                     

/**
 * The core timezone spoofing payload. Overrides `Date`, `Intl.DateTimeFormat`,
 * and the Date prototype methods inside whatever scope it runs in. Does NOT
 * include Worker-constructor interception or importScripts wrapping — those
 * are layered on top by callers that need them.
 *
 * Uses a `__SPOOF_TZ_ID__` placeholder that must be replaced with a
 * JSON-stringified IANA identifier before the payload is handed to a Worker.
 */
/**
 * The anti-fingerprint masking helpers shared by every worker payload section.
 *
 * Split out of {@link SPOOF_CORE} so a payload can carry LOCALE spoofing without
 * timezone spoofing (and vice versa) while still defining `__register` /
 * `__nativeMethod` exactly once. `SPOOF_CORE` still concatenates these first, so
 * its behavior is unchanged for existing callers.
 *
 * Nothing in here depends on `__tz_id`, which is why hoisting it above the
 * timezone body is safe.
 */
const SPOOF_MASK_HELPERS = `
// --- Function.prototype.toString masking ---
// Without this, fingerprinters (notably CreepJS) detect our overrides
// because SpoofedDTF.toString() returns the JS source instead of
// "function DateTimeFormat() { [native code] }". We maintain a
// registry of patched functions and make toString lie about them.
// The wrapper itself also lies about its own toString so it can't
// be detected by introspecting Function.prototype.toString.
//
// __register additionally sets fn.name to the native name so that
// detectors comparing Function.prototype.toString.call(fn) against
// "function " + fn.name + "() { [native code] }" (CreepJS's
// getClientCode pattern) see a consistent mask across both surfaces.
//
// Engine-specific native format: Chrome/V8 returns
//   "function X() { [native code] }"           (single line)
// while Firefox/SpiderMonkey returns
//   "function X() {\\n    [native code]\\n}"    (multi-line, 4-space indent)
// We derive __nativeP1 / __nativeP2 at runtime by splitting a
// known-native constructor's source around its name, so our mask
// matches whatever shape the host engine produces.
var __nativeToString = Function.prototype.toString;
var __overrideRegistry = new Map();
var __nativeSplit = __nativeToString.call(Number).split("Number");
var __nativeP1 = __nativeSplit[0]; // e.g. "function " or "function "
var __nativeP2 = __nativeSplit[1] || "() { [native code] }";
function __register(fn, nativeName) {
  __overrideRegistry.set(fn, nativeName);
  try {
    Object.defineProperty(fn, "name", {
      value: nativeName,
      configurable: true,
      enumerable: false,
      writable: false
    });
  } catch(e) {
    // Some engines have non-configurable name on function declarations;
    // in that case toString masking alone has to carry the stealth.
  }
}
// Concise-method form (the ES2015 { m(){} }.m syntax) so the installed
// toString has NO own "prototype" and NO [[Construct]] slot — exactly like a
// native method. A plain function expression would carry both and be a tell.
var __maskedToString = {
  toString() {
    var name = __overrideRegistry.get(this);
    if (name !== undefined) {
      return __nativeP1 + name + __nativeP2;
    }
    return __nativeToString.call(this);
  }
}.toString;
__register(__maskedToString, "toString");
Function.prototype.toString = __maskedToString;

// --- Native-method fidelity wrapper ---
// A native prototype method / static is NOT a constructor: it has no own
// "prototype" property and no [[Construct]] internal slot, so
// "new Date.prototype.getHours()" and "Reflect.construct(Array, [], getHours)"
// throw "not a constructor". A plain "function foo(){}" override carries both a
// prototype and [[Construct]], which a fingerprinter running inside a worker
// can detect (hasOwnProperty("prototype"), Reflect.construct-with-new.target).
//
// __nativeMethod wraps a spoofing implementation in a concise method — the only
// callable form that is simultaneously non-constructable, prototype-less, AND
// binds 'this' dynamically (an arrow can't carry 'this'; a function expression
// carries [[Construct]]). It also stamps the native name + arity and registers
// the wrapper for toString masking, so length/name/toString probes pass too.
// Mirrors the main realm's stripConstruct + disguiseAsNative. Constructors
// (SpoofedDate / SpoofedDTF) are intentionally NOT routed through this — they
// must keep their prototype and [[Construct]].
function __nativeMethod(fn, name, length) {
  var wrapped = {
    m() {
      return Reflect.apply(fn, this, Array.prototype.slice.call(arguments));
    }
  }.m;
  try {
    Object.defineProperty(wrapped, "name", {
      value: name,
      configurable: true,
      enumerable: false,
      writable: false
    });
  } catch (e) {
    // non-configurable name on some engines — toString masking still carries it.
  }
  try {
    Object.defineProperty(wrapped, "length", {
      value: length,
      configurable: true,
      enumerable: false,
      writable: false
    });
  } catch (e) {
    // best effort — length rarely non-configurable.
  }
  __register(wrapped, name);
  return wrapped;
}

// --- Cross-body locale hook ---
// The timezone body and the locale body are emitted independently (either can
// appear without the other), but Intl.DateTimeFormat needs BOTH axes injected
// from its single wrapper. Declaring the hook here — in the section that is
// always emitted first — means the timezone body can consult the spoofed tag
// without caring whether the locale body was included or in what order.
// Stays null unless the locale body sets it.
var __spoofLocaleTag = null;
// "Use the default locale" is NOT only \`undefined\`. ECMA-402
// CanonicalizeLocaleList builds a LIST, and an empty list is what selects the
// default — so \`[]\`, \`{length:0}\` and a Set (no \`length\`) all mean the same as
// \`undefined\`. Checking only \`undefined\` left those reporting the real locale.
// Strings are always one requested tag; Intl.Locale instances are one explicit tag
// despite having no \`length\`. Mirrors isDefaultLocaleRequest in
// content/injected/locale-overrides.ts.
function __isDefaultLocales(locales) {
  if (locales === undefined) return true;
  if (typeof locales === "string" || locales === null) return false;
  if (typeof locales !== "object") return false;
  try {
    if (Object.prototype.toString.call(locales) === "[object Intl.Locale]") return false;
    var len = Number(locales.length);
    return !(len > 0);
  } catch (e) {
    return false;
  }
}
function __localeOr(locales) {
  return __isDefaultLocales(locales) && __spoofLocaleTag ? __spoofLocaleTag : locales;
}
// --- Reported locale of default-constructed Intl instances ---
// Instances whose locale WE supplied, mapped to the tag supplied. Injecting a tag
// switches ECMA-402 ResolveLocale from "report DefaultLocale() verbatim" to
// "run BestAvailableLocale", and the latter truncates subtags per SERVICE:
// collation and plural-rules data are language-keyed, so ja-JP becomes ja for
// Collator/PluralRules while NumberFormat and DateTimeFormat keep ja-JP. No real
// browser produces that disagreement (arkenfox TZP dedupes the nine values and
// reports "locale: mixed"), so the tag is replayed from resolvedOptions().
// Mirrors injectedLocaleTags in content/injected/locale-overrides.ts, which
// carries the full rationale.
var __injectedLocaleTags = new WeakMap();
function __noteLocale(instance, callerLocales) {
  if (__isDefaultLocales(callerLocales) && __spoofLocaleTag) {
    try { __injectedLocaleTags.set(instance, __spoofLocaleTag) } catch (e) {}
  }
  return instance;
}
function __applyReportedLocale(instance, resolved) {
  try {
    var tag = __injectedLocaleTags.get(instance);
    if (tag !== undefined && resolved && typeof resolved.locale === "string") {
      resolved.locale = tag;
    }
  } catch (e) {}
  return resolved;
}

`;

/**
 * The timezone-spoofing body. Requires `__SPOOF_TZ_ID__` (JSON IANA id),
 * `__NATIVE_FRACTIONAL_OFFSET__` and `__ENGINE_ZONE_MAY_CHANGE__` (`true` /
 * `false`) to be substituted, and assumes the masking helpers are already in
 * scope.
 */
const SPOOF_TZ_BODY = `
var __tz_id = __SPOOF_TZ_ID__;
// Whether this engine's native getTimezoneOffset keeps the seconds of a
// pre-standard-time offset (SpiderMonkey, V8 from Chrome 156) or truncates them
// (V8 before 156, JavaScriptCore). Decided once by the page realm's probe (or
// the Firefox background's, for workers patched at the network layer) and baked
// in, so the worker can't disagree with the page. See native-offset-precision.ts.
var __fractionalOffset = __NATIVE_FRACTIONAL_OFFSET__;

// --- Intl.DateTimeFormat override ---
var OrigDTF = Intl.DateTimeFormat;
var origResolvedOptions = OrigDTF.prototype.resolvedOptions;
var explicitTzInstances = new WeakSet();

function SpoofedDTF() {
  var args = Array.prototype.slice.call(arguments);
  // Honor new.target so subclassing / Reflect.construct preserve the subclass
  // prototype; when called without new (DateTimeFormat() still returns an
  // instance) fall back to the native constructor as the target.
  var nt = new.target || OrigDTF;
  var opts = args[1];
  // Inject the spoofed locale in this same wrapper so resolvedOptions() reports
  // a coherent {locale, timeZone} pair and everything ICU derives from the
  // locale matches the tag we claim. No-op when locale spoofing is off, and an
  // explicit caller locale always wins.
  var loc = __localeOr(args[0]);
  if (opts && typeof opts === "object" && "timeZone" in opts) {
    var instance = Reflect.construct(OrigDTF, [loc, opts], nt);
    explicitTzInstances.add(instance);
    return __noteLocale(instance, args[0]);
  }
  var newOpts = Object.assign({}, opts || {}, { timeZone: __tz_id });
  return __noteLocale(Reflect.construct(OrigDTF, [loc, newOpts], nt), args[0]);
}
// Native prototype and supportedLocalesOf descriptors (a plain assignment made
// the static enumerable), and prototype.constructor === Intl.DateTimeFormat.
Object.defineProperty(SpoofedDTF, "prototype", {
  value: OrigDTF.prototype,
  writable: false,
  enumerable: false,
  configurable: false,
});
var __dtfSlo = Object.getOwnPropertyDescriptor(OrigDTF, "supportedLocalesOf");
if (__dtfSlo) Object.defineProperty(SpoofedDTF, "supportedLocalesOf", __dtfSlo);
Object.defineProperty(OrigDTF.prototype, "constructor", {
  value: SpoofedDTF,
  configurable: true,
  enumerable: false,
  writable: true,
});
__register(SpoofedDTF, "DateTimeFormat");
Object.defineProperty(Intl, "DateTimeFormat", {
  value: SpoofedDTF,
  writable: true,
  configurable: true,
  enumerable: false
});

var origRO = origResolvedOptions;
var spoofedRO = __nativeMethod(function resolvedOptions() {
  var result = origRO.call(this);
  if (!explicitTzInstances.has(this)) {
    result.timeZone = __tz_id;
  }
  // The locale axis needs replaying even when the timezone axis doesn't — see
  // __injectedLocaleTags.
  return __applyReportedLocale(this, result);
}, "resolvedOptions", 0);
OrigDTF.prototype.resolvedOptions = spoofedRO;

// --- Date.prototype.getTimezoneOffset override ---
var origGTZO = Date.prototype.getTimezoneOffset;
var spoofedGTZO = __nativeMethod(function getTimezoneOffset() {
  try {
    var fmt = new OrigDTF("en-US", { timeZone: __tz_id, timeZoneName: "shortOffset" });
    var parts = fmt.formatToParts(this);
    var tzPart = "";
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].type === "timeZoneName") { tzPart = parts[i].value; break; }
    }
    // Match the optional :SS group too. Modern V8 emits seconds for pre-1906
    // sub-minute LMT offsets (e.g. "GMT+9:18:59"); without this the regex fails
    // and we fall through to the native offset — leaking the REAL system zone.
    var m = /^GMT(?:([+-])(\\d{1,2})(?::?(\\d{2}))?(?::(\\d{2}))?)?$/.exec(tzPart);
    if (!m) return origGTZO.call(this);
    if (!m[1]) return 0;
    var h = parseInt(m[2], 10);
    var min = m[3] ? parseInt(m[3], 10) : 0;
    var sec = m[4] ? parseInt(m[4], 10) : 0;
    var east = (m[1] === "-" ? -1 : 1) * (h * 60 + min + sec / 60);
    var west = -east;
    // Keep or truncate the seconds of a pre-standard-time offset exactly as the
    // host engine's native method does (see __fractionalOffset above).
    var result = __fractionalOffset ? west : Math.trunc(west);
    // Native returns +0 for a zero offset. ICU 78 (Chrome 156, Firefox 159)
    // formats one as "GMT+0" rather than "GMT", which lands here, and negating
    // it gives -0, which Object.is tells apart from the page realm's +0.
    // Mirrors zeroAsPositive in content/injected/timezone-overrides.ts.
    return result === 0 ? 0 : result;
  } catch(e) {
    return origGTZO.call(this);
  }
}, "getTimezoneOffset", 0);
Date.prototype.getTimezoneOffset = spoofedGTZO;

// --- Date.prototype.toLocaleString family ---
var origTLS = Date.prototype.toLocaleString;
var origTLDS = Date.prototype.toLocaleDateString;
var origTLTS = Date.prototype.toLocaleTimeString;
var spoofedTLS = __nativeMethod(function toLocaleString() {
  var args = Array.prototype.slice.call(arguments);
  var opts = args[1] && typeof args[1] === "object" ? Object.assign({}, args[1]) : {};
  if (!("timeZone" in opts)) opts.timeZone = __tz_id;
  return origTLS.call(this, args[0], opts);
}, "toLocaleString", 0);
var spoofedTLDS = __nativeMethod(function toLocaleDateString() {
  var args = Array.prototype.slice.call(arguments);
  var opts = args[1] && typeof args[1] === "object" ? Object.assign({}, args[1]) : {};
  if (!("timeZone" in opts)) opts.timeZone = __tz_id;
  return origTLDS.call(this, args[0], opts);
}, "toLocaleDateString", 0);
var spoofedTLTS = __nativeMethod(function toLocaleTimeString() {
  var args = Array.prototype.slice.call(arguments);
  var opts = args[1] && typeof args[1] === "object" ? Object.assign({}, args[1]) : {};
  if (!("timeZone" in opts)) opts.timeZone = __tz_id;
  return origTLTS.call(this, args[0], opts);
}, "toLocaleTimeString", 0);
Date.prototype.toLocaleString = spoofedTLS;
Date.prototype.toLocaleDateString = spoofedTLDS;
Date.prototype.toLocaleTimeString = spoofedTLTS;

// --- Date.prototype getter overrides (getHours, getMinutes, etc.) ---
var getterNames = ["getHours","getMinutes","getSeconds","getDate","getDay","getMonth","getFullYear"];
var origGetters = {};
for (var gi = 0; gi < getterNames.length; gi++) {
  origGetters[getterNames[gi]] = Date.prototype[getterNames[gi]];
}
function spoofedGetter(name) {
  return function() {
    try {
      var opts = { timeZone: __tz_id, hour12: false };
      switch(name) {
        case "getHours": opts.hour = "numeric"; break;
        case "getMinutes": opts.minute = "numeric"; break;
        case "getSeconds": opts.second = "numeric"; break;
        case "getDate": opts.day = "numeric"; break;
        case "getDay": opts.weekday = "short"; break;
        case "getMonth": opts.month = "numeric"; break;
        case "getFullYear": opts.year = "numeric"; break;
      }
      var fmt = new OrigDTF("en-US", opts);
      var parts = fmt.formatToParts(this);
      if (name === "getDay") {
        var dayMap = {Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6};
        for (var di = 0; di < parts.length; di++) {
          if (parts[di].type === "weekday") return dayMap[parts[di].value] || 0;
        }
        return origGetters[name].call(this);
      }
      if (name === "getMonth") {
        for (var mi = 0; mi < parts.length; mi++) {
          if (parts[mi].type === "month") return parseInt(parts[mi].value, 10) - 1;
        }
        return origGetters[name].call(this);
      }
      var typeMap = {getHours:"hour",getMinutes:"minute",getSeconds:"second",getDate:"day",getFullYear:"year"};
      var partType = typeMap[name];
      for (var pi = 0; pi < parts.length; pi++) {
        if (parts[pi].type === partType) {
          var val = parseInt(parts[pi].value, 10);
          if (name === "getHours" && val === 24) return 0;
          return val;
        }
      }
      return origGetters[name].call(this);
    } catch(e) {
      return origGetters[name].call(this);
    }
  };
}
for (var si = 0; si < getterNames.length; si++) {
  var gName = getterNames[si];
  // All local Date getters have native arity 0.
  Date.prototype[gName] = __nativeMethod(spoofedGetter(gName), gName, 0);
}

// getMilliseconds is timezone-independent (whole-minute offsets don't affect
// the ms component), so this is a passthrough — installed only so its toString
// is masked consistently with the other getters, matching the main realm which
// also registers a passthrough here.
var __origGetMs = Date.prototype.getMilliseconds;
var __spoofedGetMs = __nativeMethod(function getMilliseconds() {
  return __origGetMs.call(this);
}, "getMilliseconds", 0);
Date.prototype.getMilliseconds = __spoofedGetMs;

// --- Date.prototype.toString / toTimeString / toDateString ---
function getLongTzName(d) {
  try {
    var f = new OrigDTF(undefined, { timeZone: __tz_id, timeZoneName: "long" });
    var p = f.formatToParts(d);
    for (var i = 0; i < p.length; i++) {
      if (p[i].type === "timeZoneName") return p[i].value;
    }
  } catch(e) {}
  return __tz_id;
}

// Every engine prints this offset as whole minutes truncated toward zero, even
// when getTimezoneOffset keeps the seconds (V8 date.cc, SpiderMonkey jsdate.cpp,
// JavaScriptCore DateConversion.cpp): 1879 Tokyo, +9:18:59, prints "GMT+0918".
function getGmtOffset(d) {
  var whole = Math.trunc(-d.getTimezoneOffset());
  var sign = whole < 0 ? "-" : "+";
  var abs = Math.abs(whole);
  var h = String(Math.floor(abs / 60)).padStart(2, "0");
  var m = String(abs % 60).padStart(2, "0");
  return "GMT" + sign + h + m;
}

Date.prototype.toString = __nativeMethod(function toString() {
  if (isNaN(this.getTime())) return "Invalid Date";
  var f = new OrigDTF("en-US", {
    timeZone: __tz_id, weekday: "short", month: "short",
    day: "2-digit", year: "numeric", hour: "2-digit",
    minute: "2-digit", second: "2-digit", hour12: false
  });
  var p = f.formatToParts(this);
  var get = function(t) { for (var i=0;i<p.length;i++) if(p[i].type===t) return p[i].value; return ""; };
  var hr = get("hour"); if (hr === "24") hr = "00";
  var offset = getGmtOffset(this);
  var tzName = getLongTzName(this);
  return get("weekday") + " " + get("month") + " " + get("day") + " " + get("year") + " " +
    hr + ":" + get("minute") + ":" + get("second") + " " + offset + " (" + tzName + ")";
}, "toString", 0);

Date.prototype.toTimeString = __nativeMethod(function toTimeString() {
  if (isNaN(this.getTime())) return "Invalid Date";
  var f = new OrigDTF("en-US", {
    timeZone: __tz_id, hour: "2-digit", minute: "2-digit",
    second: "2-digit", hour12: false
  });
  var p = f.formatToParts(this);
  var get = function(t) { for (var i=0;i<p.length;i++) if(p[i].type===t) return p[i].value; return ""; };
  var hr = get("hour"); if (hr === "24") hr = "00";
  var offset = getGmtOffset(this);
  var tzName = getLongTzName(this);
  return hr + ":" + get("minute") + ":" + get("second") + " " + offset + " (" + tzName + ")";
}, "toTimeString", 0);

Date.prototype.toDateString = __nativeMethod(function toDateString() {
  if (isNaN(this.getTime())) return "Invalid Date";
  var f = new OrigDTF("en-US", {
    timeZone: __tz_id, weekday: "short", month: "short",
    day: "2-digit", year: "numeric"
  });
  var p = f.formatToParts(this);
  var get = function(t) { for (var i=0;i<p.length;i++) if(p[i].type===t) return p[i].value; return ""; };
  return get("weekday") + " " + get("month") + " " + get("day") + " " + get("year");
}, "toDateString", 0);

// --- Date constructor + Date.parse override ---
// The prototype overrides above spoof how an existing Date is READ. But
// constructing a Date from an ambiguous local-time string ("2020-06-01T12:00:00")
// or from multi-argument components interprets those in the worker's REAL system
// zone, producing an epoch a page can diff against the main thread to recover the
// real offset. Mirror the main-realm date-constructor.ts: detect ambiguous inputs
// and shift the epoch by (realOffset - spoofedOffset) so construction behaves as
// if the worker were in the spoofed zone. origGTZO (captured above) is the native
// getTimezoneOffset — i.e. the REAL system offset — which is exactly what the
// adjustment needs.
var OrigDate = Date;
var OrigDateParse = Date.parse;

// Parse "GMT±HH:MM:SS" / "GMT±HH:MM" / "GMT±HHMM" / "GMT" into minutes east of
// UTC (fractional for sub-minute LMT offsets), or null. The :SS group keeps
// full precision so worker offsets match the main realm and native engine.
function __parseOffsetEast(tzPart) {
  var m = /^GMT(?:([+-])(\\d{1,2})(?::?(\\d{2}))?(?::(\\d{2}))?)?$/.exec(tzPart);
  if (!m) return null;
  if (!m[1]) return 0;
  var h = parseInt(m[2], 10);
  var mn = m[3] ? parseInt(m[3], 10) : 0;
  var sc = m[4] ? parseInt(m[4], 10) : 0;
  return (m[1] === "+" ? 1 : -1) * (h * 60 + mn + sc / 60);
}

// Spoofed-zone offset (minutes east of UTC) at a given instant.
function __spoofedOffsetEast(date, fallback) {
  try {
    var f = new OrigDTF("en-US", {
      timeZone: __tz_id,
      timeZoneName: "shortOffset",
    });
    var parts = f.formatToParts(date);
    var tzPart = "GMT";
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].type === "timeZoneName") { tzPart = parts[i].value; break; }
    }
    var off = __parseOffsetEast(tzPart);
    return off === null ? fallback : off;
  } catch (e) {
    return fallback;
  }
}

// Ambiguous = no explicit tz designator (Z / UTC / GMT / ±HH[:MM]); an ISO
// date-only string (YYYY-MM-DD) is explicit UTC per spec, so not ambiguous.
function __isAmbiguousDateString(str) {
  var t = str.trim();
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(t)) return false;
  var explicit =
    /Z$/i.test(t) ||
    /\\b(?:UTC|GMT)\\b/i.test(str) ||
    /[+-]\\d{2}(?::?\\d{2})?$/.test(t);
  return !explicit;
}

// Real system IANA zone id, resolved via the NATIVE (pre-spoof) resolvedOptions
// so it isn't masked by our own DateTimeFormat override. Cached for the realm.
var __realTzId;
function __getRealTzId() {
  if (__realTzId !== undefined) return __realTzId;
  try {
    __realTzId = origResolvedOptions.call(new OrigDTF()).timeZone;
  } catch (e) {
    __realTzId = "UTC";
  }
  return __realTzId;
}

// True in Chromium's Engine-level Spoofing, where the engine's zone can change
// under this worker after it cached it (an override that lands later). Baked in
// by the page realm; false on every other path.
var __engineZoneMayChange = __ENGINE_ZONE_MAY_CHANGE__;

function __realOffsetEastFor(date, id) {
  try {
    var f = new OrigDTF("en-US", { timeZone: id, timeZoneName: "shortOffset" });
    var parts = f.formatToParts(date);
    var tzPart = "GMT";
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].type === "timeZoneName") { tzPart = parts[i].value; break; }
    }
    var off = __parseOffsetEast(tzPart);
    return off === null ? -origGTZO.call(date) : off;
  } catch (e) {
    return -origGTZO.call(date);
  }
}

// Real system offset (minutes east of UTC) at an instant, at FULL sub-minute
// precision. Must NOT use getTimezoneOffset(): V8 truncates it while the native
// Date constructor keeps the fraction, and mixing the two leaks the dropped
// seconds into the adjustment (the "186.9333 vs 186.4667" Sao_Paulo drift).
// Native getTimezoneOffset is still the check that the cached zone is current:
// it differs by under a minute only through truncation.
function __realOffsetEast(date) {
  var off = __realOffsetEastFor(date, __getRealTzId());
  if (__engineZoneMayChange && Math.abs(off + origGTZO.call(date)) >= 1) {
    __realTzId = undefined;
    off = __realOffsetEastFor(date, __getRealTzId());
  }
  return off;
}

// ms to add to an epoch so a real-zone interpretation becomes a spoofed-zone
// one. Mirrors computeEpochAdjustment: resolve real + spoofed offsets at the
// same (full) precision, refine once for DST boundaries. No truncation here —
// both engines' constructors interpret local time at full precision; only
// getTimezoneOffset rounds, and it does so on its own path.
function __computeEpochAdjustment(parsedDate) {
  var realOffset = -__realOffsetEast(parsedDate); // minutes, positive = west, full precision
  var utcEpoch = parsedDate.getTime() + realOffset * 60000;
  try {
    var est = __spoofedOffsetEast(new OrigDate(utcEpoch), 0);
    var probe = new OrigDate(utcEpoch - est * 60000);
    var spoofedOffset = __spoofedOffsetEast(probe, est);
    if (spoofedOffset !== est) {
      var refined = new OrigDate(utcEpoch - spoofedOffset * 60000);
      spoofedOffset = __spoofedOffsetEast(refined, spoofedOffset);
    }
    return Math.round((-spoofedOffset - realOffset) * 60000);
  } catch (e) {
    return 0;
  }
}

function __spoofedDateParse(str) {
  if (typeof str !== "string") return OrigDateParse(str);
  var epoch = OrigDateParse(str);
  if (isNaN(epoch)) return NaN;
  if (__isAmbiguousDateString(str)) {
    return epoch + __computeEpochAdjustment(new OrigDate(epoch));
  }
  return epoch;
}

function __multiArgList(args) {
  return [
    args[0],
    args[1],
    args[2] != null ? args[2] : 1,
    args[3] != null ? args[3] : 0,
    args[4] != null ? args[4] : 0,
    args[5] != null ? args[5] : 0,
    args[6] != null ? args[6] : 0
  ];
}

function __multiArgDate(args) {
  return Reflect.construct(OrigDate, __multiArgList(args));
}

function SpoofedDate() {
  var args = Array.prototype.slice.call(arguments);
  var nt = new.target;
  // Called without new → current time as a string. Native returns a
  // system-zone string; route through the spoofed toString so it matches
  // "new Date().toString()" (CreepJS valid.date consistency).
  if (nt === undefined) {
    return new OrigDate().toString();
  }
  // Construct through new.target so subclassing / Reflect.construct preserve
  // the caller's prototype (native fidelity). For the ordinary new Date() case
  // nt is SpoofedDate, whose prototype IS OrigDate.prototype.
  var construct = function (ctorArgs) {
    return Reflect.construct(OrigDate, ctorArgs, nt);
  };
  if (args.length === 0) return construct([]);
  if (args.length === 1) {
    var a = args[0];
    if (typeof a === "number") return construct([a]);
    if (typeof a === "string") {
      try {
        var parsed = new OrigDate(a);
        if (isNaN(parsed.getTime())) return construct([a]);
        if (__isAmbiguousDateString(a)) {
          return construct([parsed.getTime() + __computeEpochAdjustment(parsed)]);
        }
        return construct([a]);
      } catch (e) {
        return construct([a]);
      }
    }
    return construct([a]);
  }
  try {
    var p = __multiArgDate(args);
    return construct([p.getTime() + __computeEpochAdjustment(p)]);
  } catch (e) {
    return construct(__multiArgList(args));
  }
}

// Native prototype descriptor: non-writable, non-enumerable, non-configurable.
Object.defineProperty(SpoofedDate, "prototype", {
  value: OrigDate.prototype,
  writable: false,
  enumerable: false,
  configurable: false,
});
Object.defineProperty(SpoofedDate, "name", {
  value: "Date",
  configurable: true,
  enumerable: false,
  writable: false,
});
Object.defineProperty(SpoofedDate, "length", {
  value: 7,
  configurable: true,
  enumerable: false,
  writable: false,
});
// Copy the statics in the native own-key order, with the native descriptors,
// putting the parse override at parse's native position: appending it after
// the copied ones put "parse" after "UTC", which no native Date has.
var __dateSkip = { prototype: 1, name: 1, length: 1 };
var __dateParse = __nativeMethod(__spoofedDateParse, "parse", 1);
var __dateStatics = Object.getOwnPropertyNames(OrigDate);
for (var __dsi = 0; __dsi < __dateStatics.length; __dsi++) {
  var __sp = __dateStatics[__dsi];
  if (__dateSkip[__sp]) continue;
  var __spd = Object.getOwnPropertyDescriptor(OrigDate, __sp);
  if (!__spd) continue;
  if (__sp === "parse") __spd.value = __dateParse;
  Object.defineProperty(SpoofedDate, __sp, __spd);
}
try {
  Object.setPrototypeOf(SpoofedDate, Function.prototype);
} catch (e) {
  /* best effort */
}
__register(SpoofedDate, "Date");
Object.defineProperty(OrigDate.prototype, "constructor", {
  value: SpoofedDate,
  configurable: true,
  enumerable: false,
  writable: true,
});
try {
  Object.defineProperty(self, "Date", {
    value: SpoofedDate,
    writable: true,
    configurable: true,
    enumerable: false,
  });
} catch (e) {
  self.Date = SpoofedDate;
}

// --- Date setter overrides (local wall-clock setters) ---
// The getters above read in the spoofed zone; without matching setters,
// "d.setHours(9); d.getHours()" doesn't round-trip (set writes in the real
// zone, get reads in the spoofed zone) — a self-inconsistency detectable
// inside the worker alone, and the resulting epoch differs from the main
// thread. Mirror date-setters.ts: read the current spoofed wall-clock parts,
// substitute the changed components, recompose the UTC epoch through the
// spoofed offset (with one DST refinement), and commit via native setTime.
// setMilliseconds / setTime / setUTC* are timezone-independent and left native.
var __origSetHours = OrigDate.prototype.setHours;
var __origSetMinutes = OrigDate.prototype.setMinutes;
var __origSetSeconds = OrigDate.prototype.setSeconds;
var __origSetDate = OrigDate.prototype.setDate;
var __origSetMonth = OrigDate.prototype.setMonth;
var __origSetFullYear = OrigDate.prototype.setFullYear;
var __origSetTime = OrigDate.prototype.setTime;

// Resolve a date's wall-clock components in the spoofed zone. month0 is
// 0-indexed to match Date.UTC / the constructor. Milliseconds are read from
// the native getter (timezone-independent for whole-minute offsets).
function __spoofedParts(date) {
  var f = new OrigDTF("en-US", {
    timeZone: __tz_id,
    hour12: false,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  var parts = f.formatToParts(date);
  var o = {};
  for (var i = 0; i < parts.length; i++) {
    o[parts[i].type] = parts[i].value;
  }
  var hour = parseInt(o.hour, 10);
  if (hour === 24) hour = 0;
  return {
    year: parseInt(o.year, 10),
    month0: parseInt(o.month, 10) - 1,
    day: parseInt(o.day, 10),
    hour: hour,
    minute: parseInt(o.minute, 10),
    second: parseInt(o.second, 10),
  };
}

// UTC epoch that, read back in the spoofed zone, yields the given wall-clock
// components. Refines the offset once against the final instant for DST.
function __composeUtcFromSpoofedLocal(year, month0, day, hour, minute, second, ms) {
  if (
    !isFinite(year) || !isFinite(month0) || !isFinite(day) || !isFinite(hour) ||
    !isFinite(minute) || !isFinite(second) || !isFinite(ms)
  ) {
    return NaN;
  }
  var rawUtc;
  if (year >= 0 && year <= 99) {
    // setFullYear-style small years are literal, not 1900+year like Date.UTC.
    var tmp = new OrigDate(OrigDate.UTC(2000, month0, day, hour, minute, second, ms));
    tmp.setUTCFullYear(Math.trunc(year));
    rawUtc = tmp.getTime();
  } else {
    rawUtc = OrigDate.UTC(year, month0, day, hour, minute, second, ms);
  }
  if (!isFinite(rawUtc)) return NaN;
  var est = __spoofedOffsetEast(new OrigDate(rawUtc), 0);
  var probe1 = new OrigDate(rawUtc - est * 60000);
  var offset = __spoofedOffsetEast(probe1, est);
  var utcEpoch = rawUtc - offset * 60000;
  var refined = __spoofedOffsetEast(new OrigDate(utcEpoch), offset);
  if (refined !== offset) {
    offset = refined;
    utcEpoch = rawUtc - offset * 60000;
  }
  return utcEpoch;
}

function __spoofedSetHours(h, m, s, ms) {
  var a = arguments;
  try {
    if (isNaN(this.getTime())) return NaN;
    var p = __spoofedParts(this);
    var nh = Number(h);
    var nm = a.length >= 2 ? Number(m) : p.minute;
    var ns = a.length >= 3 ? Number(s) : p.second;
    var nms = a.length >= 4 ? Number(ms) : this.getMilliseconds();
    var e = __composeUtcFromSpoofedLocal(p.year, p.month0, p.day, nh, nm, ns, nms);
    __origSetTime.call(this, e);
    return e;
  } catch (err) {
    return __origSetHours.apply(this, a);
  }
}

function __spoofedSetMinutes(m, s, ms) {
  var a = arguments;
  try {
    if (isNaN(this.getTime())) return NaN;
    var p = __spoofedParts(this);
    var nm = Number(m);
    var ns = a.length >= 2 ? Number(s) : p.second;
    var nms = a.length >= 3 ? Number(ms) : this.getMilliseconds();
    var e = __composeUtcFromSpoofedLocal(p.year, p.month0, p.day, p.hour, nm, ns, nms);
    __origSetTime.call(this, e);
    return e;
  } catch (err) {
    return __origSetMinutes.apply(this, a);
  }
}

function __spoofedSetSeconds(s, ms) {
  var a = arguments;
  try {
    if (isNaN(this.getTime())) return NaN;
    var p = __spoofedParts(this);
    var ns = Number(s);
    var nms = a.length >= 2 ? Number(ms) : this.getMilliseconds();
    var e = __composeUtcFromSpoofedLocal(p.year, p.month0, p.day, p.hour, p.minute, ns, nms);
    __origSetTime.call(this, e);
    return e;
  } catch (err) {
    return __origSetSeconds.apply(this, a);
  }
}

function __spoofedSetDate(d) {
  var a = arguments;
  try {
    if (isNaN(this.getTime())) return NaN;
    var p = __spoofedParts(this);
    var e = __composeUtcFromSpoofedLocal(
      p.year, p.month0, Number(d), p.hour, p.minute, p.second, this.getMilliseconds()
    );
    __origSetTime.call(this, e);
    return e;
  } catch (err) {
    return __origSetDate.apply(this, a);
  }
}

function __spoofedSetMonth(m, d) {
  var a = arguments;
  try {
    if (isNaN(this.getTime())) return NaN;
    var p = __spoofedParts(this);
    var nMonth = Number(m);
    var nDay = a.length >= 2 ? Number(d) : p.day;
    var e = __composeUtcFromSpoofedLocal(
      p.year, nMonth, nDay, p.hour, p.minute, p.second, this.getMilliseconds()
    );
    __origSetTime.call(this, e);
    return e;
  } catch (err) {
    return __origSetMonth.apply(this, a);
  }
}

function __spoofedSetFullYear(y, m, d) {
  var a = arguments;
  try {
    var epoch = this.getTime();
    // Spec: setFullYear on a NaN date starts from epoch 0.
    var p = isNaN(epoch) ? __spoofedParts(new OrigDate(0)) : __spoofedParts(this);
    var ms = isNaN(epoch) ? 0 : this.getMilliseconds();
    var nYear = Number(y);
    var nMonth = a.length >= 2 ? Number(m) : p.month0;
    var nDay = a.length >= 3 ? Number(d) : p.day;
    var e = __composeUtcFromSpoofedLocal(nYear, nMonth, nDay, p.hour, p.minute, p.second, ms);
    __origSetTime.call(this, e);
    return e;
  } catch (err) {
    return __origSetFullYear.apply(this, a);
  }
}

function __installSetter(name, fn, length) {
  OrigDate.prototype[name] = __nativeMethod(fn, name, length);
}
// Native arities: setHours(4) setMinutes(3) setSeconds(2) setDate(1)
// setMonth(2) setFullYear(3).
__installSetter("setHours", __spoofedSetHours, 4);
__installSetter("setMinutes", __spoofedSetMinutes, 3);
__installSetter("setSeconds", __spoofedSetSeconds, 2);
__installSetter("setDate", __spoofedSetDate, 1);
__installSetter("setMonth", __spoofedSetMonth, 2);
__installSetter("setFullYear", __spoofedSetFullYear, 3);

// --- Temporal.Now override ---
// Temporal.Now.timeZoneId() returns the system zone, and the plain*ISO /
// zonedDateTimeISO methods read the system zone when called with no explicit
// timezone argument — both leak the real timezone inside a worker even when
// Date/Intl are spoofed. Mirror the main-realm temporal.ts overrides: return
// the spoofed identifier for timeZoneId, and substitute it whenever the caller
// passed no explicit zone. The ZonedDateTime offset getters are intentionally
// left untouched — once the zone is spoofed they already derive the correct
// (spoofed) offset. Feature-detected: a no-op on engines without Temporal.
if (typeof Temporal !== "undefined" && Temporal && Temporal.Now) {
  try {
    var __TNow = Temporal.Now;
    var __origTZId = __TNow.timeZoneId.bind(__TNow);
    var __origPDTISO = __TNow.plainDateTimeISO.bind(__TNow);
    var __origPDISO = __TNow.plainDateISO.bind(__TNow);
    var __origPTISO = __TNow.plainTimeISO.bind(__TNow);
    var __origZDTISO = __TNow.zonedDateTimeISO.bind(__TNow);

    var __installNow = function(name, fn) {
      // All Temporal.Now.* methods have native arity 0.
      var wrapped = __nativeMethod(fn, name, 0);
      var d = Object.getOwnPropertyDescriptor(__TNow, name);
      Object.defineProperty(__TNow, name, {
        value: wrapped,
        writable: d ? d.writable : true,
        configurable: d ? d.configurable : true,
        enumerable: d ? d.enumerable : false
      });
    };

    // Keep __origTZId referenced so a future change can delegate to it; the
    // spoofed timeZoneId returns the baked identifier directly.
    void __origTZId;

    __installNow("timeZoneId", function timeZoneId() { return __tz_id; });
    __installNow("plainDateTimeISO", function plainDateTimeISO(tz) {
      return __origPDTISO(tz === undefined ? __tz_id : tz);
    });
    __installNow("plainDateISO", function plainDateISO(tz) {
      return __origPDISO(tz === undefined ? __tz_id : tz);
    });
    __installNow("plainTimeISO", function plainTimeISO(tz) {
      return __origPTISO(tz === undefined ? __tz_id : tz);
    });
    __installNow("zonedDateTimeISO", function zonedDateTimeISO(tz) {
      return __origZDTISO(tz === undefined ? __tz_id : tz);
    });
  } catch(e) {
    // Temporal override failed — leave originals in place.
  }
}
`;

/**
 * The locale ("Reported Language") spoofing body for worker scopes.
 *
 * Workers get their own `WorkerNavigator`, their own `Intl` constructors, and
 * their own primitive prototypes, so without this a page can read its real
 * language from inside a Worker even though the main realm reports the spoofed
 * one — and a main-realm/worker mismatch is precisely the kind of internal
 * inconsistency this feature exists to avoid.
 *
 * Independent of the timezone body: either can be emitted without the other.
 * Assumes the masking helpers are in scope and that `__SPOOF_LOCALE__` has been
 * substituted with a `{ tag, languages }` object.
 *
 * Mirrors `content/injected/locale-overrides.ts`: inject the tag into the
 * engine's native implementation and return the engine's own result, so every
 * value ICU derives from the locale stays consistent with the reported tag.
 * `Intl.DateTimeFormat` is handled by the timezone body, which injects the
 * locale alongside the zone in one wrapper.
 */
const SPOOF_LOCALE_CORE = `
var __locale = __SPOOF_LOCALE__;

if (__locale && __locale.tag) {
  // Publish the tag on the shared hook declared in the masking helpers, so the
  // timezone body's Intl.DateTimeFormat wrapper injects the locale too —
  // regardless of which body was emitted first.
  __spoofLocaleTag = __locale.tag;

  // --- WorkerNavigator.language / .languages ---
  try {
    var __navProto = null;
    if (typeof WorkerNavigator !== "undefined" && WorkerNavigator.prototype) {
      __navProto = WorkerNavigator.prototype;
    } else if (typeof navigator !== "undefined" && navigator) {
      __navProto = Object.getPrototypeOf(navigator);
    }
    if (__navProto) {
      var __installLangGetter = function(name, produce) {
        var d = Object.getOwnPropertyDescriptor(__navProto, name);
        if (!d || typeof d.get !== "function") return;
        var nativeGet = d.get;
        // Concise-method form so the getter has no own "prototype" and no
        // [[Construct]] slot, matching a native accessor.
        var g = {
          get() {
            try {
              return produce();
            } catch (e) {
              return Reflect.apply(nativeGet, this, []);
            }
          }
        }.get;
        __register(g, "get " + name);
        Object.defineProperty(__navProto, name, {
          get: g,
          set: d.set,
          configurable: d.configurable,
          enumerable: d.enumerable
        });
      };
      __installLangGetter("language", function() { return __locale.tag; });
      __installLangGetter("languages", function() {
        // Fresh frozen copy per read so a page can't mutate our state or notice
        // the same array object being handed out twice.
        return Object.freeze(__locale.languages.slice());
      });
    }
  } catch (e) {
    // No WorkerNavigator prototype reachable — leave the natives in place.
  }

  // --- Default locale for the Intl constructors ---
  // DateTimeFormat is deliberately absent: the timezone body's SpoofedDTF
  // injects the locale together with the zone.
  try {
    var __intlLocaleCtors = [
      "NumberFormat",
      "Collator",
      "RelativeTimeFormat",
      "ListFormat",
      "PluralRules",
      "DisplayNames",
      "Segmenter",
      "DurationFormat"
    ];
    for (var __li = 0; __li < __intlLocaleCtors.length; __li++) {
      (function(name) {
        try {
          var Native = Intl[name];
          if (typeof Native !== "function") return; // not on this engine
          var nativeProto = Native.prototype;
          function SpoofedIntlCtor() {
            var args = Array.prototype.slice.call(arguments);
            var nt = new.target || Native;
            // Inject only when the caller requested no locale; an explicit
            // request must be honored verbatim. Note \`[]\` and other empty
            // array-likes count as "no request" — see __isDefaultLocales.
            var injected = args.slice();
            if (injected.length === 0) injected.push(undefined);
            if (__isDefaultLocales(injected[0])) injected[0] = __locale.tag;
            try {
              // Note the injected tag so resolvedOptions() reports it verbatim
              // instead of the engine's per-service truncation. Not done on the
              // fallback path, which uses the caller's own arguments.
              return __noteLocale(Reflect.construct(Native, injected, nt), args[0]);
            } catch (inner) {
              // Never let the injected tag break a construction the page would
              // otherwise have completed: retry with the caller's own arguments
              // so the native error (or success) is reproduced exactly.
              return Reflect.construct(Native, args, nt);
            }
          }
          __register(SpoofedIntlCtor, name);
          try {
            Object.defineProperty(SpoofedIntlCtor, "length", {
              value: Native.length,
              configurable: true,
              enumerable: false,
              writable: false
            });
          } catch (e) {
            // best effort
          }
          // Keep prototype identity so instanceof and brand checks still pass.
          // Native descriptors for prototype and supportedLocalesOf (a plain
          // assignment made the static enumerable), and
          // prototype.constructor pointing at the override, as natively.
          Object.defineProperty(SpoofedIntlCtor, "prototype", {
            value: nativeProto,
            writable: false,
            enumerable: false,
            configurable: false
          });
          var sloDesc = Object.getOwnPropertyDescriptor(Native, "supportedLocalesOf");
          if (sloDesc) Object.defineProperty(SpoofedIntlCtor, "supportedLocalesOf", sloDesc);
          try {
            var ctorDesc = Object.getOwnPropertyDescriptor(nativeProto, "constructor");
            if (ctorDesc && ctorDesc.value === Native) {
              ctorDesc.value = SpoofedIntlCtor;
              Object.defineProperty(nativeProto, "constructor", ctorDesc);
            }
          } catch (e) {
            // best effort
          }
          Intl[name] = SpoofedIntlCtor;
          // Report the injected tag rather than the engine's per-service
          // truncation of it, so all the Intl constructors agree.
          try {
            var roDesc = Object.getOwnPropertyDescriptor(nativeProto, "resolvedOptions");
            if (roDesc && typeof roDesc.value === "function") {
              var nativeRO = roDesc.value;
              var wrappedRO = __nativeMethod(function resolvedOptions() {
                // Native first and unguarded: on a foreign \`this\` its brand
                // check must throw the genuine error.
                return __applyReportedLocale(this, nativeRO.call(this));
              }, "resolvedOptions", nativeRO.length);
              Object.defineProperty(nativeProto, "resolvedOptions", {
                value: wrappedRO,
                writable: roDesc.writable,
                configurable: roDesc.configurable,
                enumerable: roDesc.enumerable
              });
            }
          } catch (e) {
            // Leave resolvedOptions native for this constructor.
          }
        } catch (e) {
          // Leave this constructor native; the others still install.
        }
      })(__intlLocaleCtors[__li]);
    }
  } catch (e) {
    // Intl unavailable — nothing to do.
  }

  // --- toLocale* / localeCompare on the primitive prototypes ---
  try {
    var __patchWorkerLocaleMethod = function(ctor, name, localesIndex) {
      try {
        if (!ctor || !ctor.prototype) return;
        var d = Object.getOwnPropertyDescriptor(ctor.prototype, name);
        if (!d || typeof d.value !== "function") return;
        var native = d.value;
        var wrapped = __nativeMethod(function() {
          var args = Array.prototype.slice.call(arguments);
          while (args.length <= localesIndex) args.push(undefined);
          if (args[localesIndex] === undefined) args[localesIndex] = __locale.tag;
          try {
            return Reflect.apply(native, this, args);
          } catch (inner) {
            return Reflect.apply(native, this, Array.prototype.slice.call(arguments));
          }
        }, name, native.length);
        Object.defineProperty(ctor.prototype, name, {
          value: wrapped,
          writable: d.writable,
          configurable: d.configurable,
          enumerable: d.enumerable
        });
      } catch (e) {
        // Leave this method native.
      }
    };
    // \`locales\` is argument 0 everywhere except localeCompare, which takes the
    // string to compare against first.
    if (typeof Number !== "undefined") __patchWorkerLocaleMethod(Number, "toLocaleString", 0);
    if (typeof BigInt !== "undefined") __patchWorkerLocaleMethod(BigInt, "toLocaleString", 0);
    if (typeof Array !== "undefined") __patchWorkerLocaleMethod(Array, "toLocaleString", 0);
    if (typeof String !== "undefined") {
      __patchWorkerLocaleMethod(String, "localeCompare", 1);
      // Locale-sensitive case mapping genuinely differs by locale (Turkish
      // dotless i), so leaving these native would contradict the reported tag.
      __patchWorkerLocaleMethod(String, "toLocaleUpperCase", 0);
      __patchWorkerLocaleMethod(String, "toLocaleLowerCase", 0);
    }
  } catch (e) {
    // Leave the primitives native.
  }
}
`;

/**
 * The core timezone spoofing payload (masking helpers + timezone body), with
 * the `__SPOOF_TZ_ID__`, `__NATIVE_FRACTIONAL_OFFSET__` and
 * `__ENGINE_ZONE_MAY_CHANGE__` placeholders still in place. Callers build
 * through {@link buildWorkerSpoofCore}, which substitutes them.
 */
const SPOOF_CORE = `${SPOOF_MASK_HELPERS}\n${SPOOF_TZ_BODY}`;

/**
 * Build a minimal standalone payload suitable for prepending to a worker
 * script response. Wraps the spoofing core in an IIFE so it doesn't leak
 * its `var` declarations into the worker's global scope.
 *
 * Returns an empty string when neither `identifier` nor `locale` is set —
 * callers should treat that as "don't modify the response."
 *
 * `fractionalOffset` is the page engine's `getTimezoneOffset` precision, and
 * `engineZoneMayChange` whether its zone can change under the worker (see
 * {@link buildWorkerSpoofCore}).
 */
function buildStandaloneWorkerPayload(
  identifier                           ,
  locale                                         ,
  fractionalOffset         ,
  engineZoneMayChange         
)         {
  const core = buildWorkerSpoofCore(identifier, locale, fractionalOffset, engineZoneMayChange);
  if (!core) return "";
  return `(function(){\n"use strict";\n${core}\n})();\n`;
}

/**
 * Assemble the spoofing core for a worker scope: masking helpers, plus whichever
 * of the timezone and locale bodies apply, with their placeholders substituted.
 *
 * Returns an empty string when neither axis is active — callers treat that as
 * "don't modify the worker."
 *
 * Both worker paths (the injected constructor wrapper and the Firefox response
 * filter) go through here so a worker caught by either sees an identical core.
 * Either axis alone is sufficient: a user can spoof a locale with no location
 * (hence no timezone), or a timezone with no locale.
 *
 * `fractionalOffset` is baked into the timezone body as a literal: true when the
 * engine's native `getTimezoneOffset` keeps the seconds of a pre-standard-time
 * offset, false when it truncates them. It is required, not defaulted, so a
 * caller can't silently pick an answer that disagrees with the page realm.
 *
 * `engineZoneMayChange` is baked in the same way: true when the page realm is in
 * Chromium's Engine-level Spoofing, where the engine's own zone can change under
 * the worker after it cached it, so the worker re-checks its cached real zone.
 * Required for the same reason; false on the Firefox network path.
 */
function buildWorkerSpoofCore(
  identifier                           ,
  locale                                         ,
  fractionalOffset         ,
  engineZoneMayChange         
)         {
  if (!identifier && !locale) return "";

  // Masking helpers first — both bodies depend on them, and the helpers declare
  // the `__localeOr` hook the timezone body's DateTimeFormat wrapper consults.
  //
  // Built by string concatenation, not an array: the injected script's worker
  // relay calls this at its settings flush, after page scripts may have
  // replaced `Array.prototype.push` / `join`, and such a hook would receive
  // the payload being built. String `+` calls no page-patchable method. The
  // output is the same string the `[...].join("\n")` form produced.
  let out = SPOOF_MASK_HELPERS;

  // Callback form throughout so any `$`-backreference patterns in the
  // substituted JSON (unlikely for real IANA IDs / BCP47 tags but possible for
  // user input) are passed through literally.
  if (identifier) {
    const idJson = JSON.stringify(identifier);
    // The fixed literal goes in first, so nothing inside the identifier can be
    // mistaken for its placeholder.
    const fractionalLiteral = fractionalOffset === true ? "true" : "false";
    const engineLiteral = engineZoneMayChange === true ? "true" : "false";
    out +=
      "\n" +
      SPOOF_TZ_BODY.replace("__NATIVE_FRACTIONAL_OFFSET__", () => fractionalLiteral)
        .replace("__ENGINE_ZONE_MAY_CHANGE__", () => engineLiteral)
        .replace("__SPOOF_TZ_ID__", () => idJson);
  }
  if (locale) {
    const localeJson = JSON.stringify(locale);
    out += "\n" + SPOOF_LOCALE_CORE.replace("__SPOOF_LOCALE__", () => localeJson);
  }

  return out;
}


Object.defineProperty(exports,"SPOOF_MASK_HELPERS",{enumerable:true,get:()=>SPOOF_MASK_HELPERS});
Object.defineProperty(exports,"SPOOF_LOCALE_CORE",{enumerable:true,get:()=>SPOOF_LOCALE_CORE});
Object.defineProperty(exports,"SPOOF_CORE",{enumerable:true,get:()=>SPOOF_CORE});
Object.defineProperty(exports,"buildStandaloneWorkerPayload",{enumerable:true,get:()=>buildStandaloneWorkerPayload});
Object.defineProperty(exports,"buildWorkerSpoofCore",{enumerable:true,get:()=>buildWorkerSpoofCore});
}
};const cache=Object.create(null);function require(id){if(cache[id])return cache[id];if(!modules[id])throw Error("缺少时区模块");const out=cache[id]={};modules[id](out,require);return out;}
// 本地入口：上游时区算法与本工程配置协议的唯一接合点，构建后进入 timezone-main.js。
if(globalThis.__ipgeoTimezoneInstalled)return;
const base='src/content/injected/';
const state=require(base+'state.ts');
const helpers=require(base+'timezone-helpers.ts');
const masking=require(base+'function-masking.ts');
const nativeDTF=state.OriginalDateTimeFormat;
const applyCallbacks=require(base+'settings-listener.ts');
let revision=-1,sequence=-1,mode="waiting";
const eventName='__ipgeo_timezone_settings_v1',ackName='__ipgeo_timezone_ack_v1';
Object.defineProperty(globalThis,'__ipgeoTimezoneInstalled',{value:true,enumerable:false,configurable:false,writable:false});
function ack(){nativeDispatch.call(window,new CustomEvent(ackName,{detail:JSON.stringify({sequence,mode})}));}
const nativeAdd=EventTarget.prototype.addEventListener,nativeDispatch=EventTarget.prototype.dispatchEvent;
function apply(raw){
 let p;try{p=JSON.parse(raw);}catch{return;}
 if(!p||!Number.isSafeInteger(p.revision)||!Number.isSafeInteger(p.sequence)||p.revision<revision||p.revision===revision&&p.sequence<sequence)return;
 if(typeof p.enabled!=='boolean'||typeof p.timezone!=='string'||p.timezone.length>128)return;
 const active=p.enabled&&!!p.timezone;
 if(active){try{new nativeDTF('en',{timeZone:p.timezone});}catch{return;}}
 revision=p.revision;sequence=p.sequence;const requestedNative=p.nativeEnhancement===true;
 const tz=active?{identifier:p.timezone,offset:0,dstOffset:0}:null;
 const owned=active&&p.nativeSettled===true&&p.nativeApplied===true&&helpers.engineReportsZone(p.timezone);
 state.setEngineTimezoneMode(active&&requestedNative);
 state.setEngineTimezoneData(owned?tz:null);state.setTimezoneData(owned?null:tz);
 state.setLocaleData(null);state.setSpoofingEnabled(active);state.setSettingsReceived(true);
 mode=!active?'native':owned?'engine':'js';
 applyCallbacks.notify();ack();
}
nativeAdd.call(window,eventName,event=>{if(typeof event.detail==='string')apply(event.detail);});
masking.initFunctionMasking();
require(base+'date-constructor.ts').installDateConstructor();
require(base+'timezone-overrides.ts').installTimezoneOverrides();
require(base+'date-getters.ts').installDateGetterOverrides();
require(base+'date-setters.ts').installDateSetterOverrides();
require(base+'date-formatting.ts').installDateFormattingOverrides();
require(base+'temporal.ts').installTemporalOverrides();
require(base+'document-overrides.ts').installDocumentOverrides();
let ownTop=true;try{void window.top.location.href;}catch{ownTop=false;}
if(ownTop){require(base+'iframe-patching.ts').installIframePatching();require(base+'dom-insertion.ts').installDomInsertionWrapping();require(base+'worker-patching.ts').installWorkerPatching();}
ack();

})();
