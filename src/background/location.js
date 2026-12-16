import { coordinateNumber, normalizeManualLocationConfig, normalizeTimezoneConfig } from './environment.js';
import { DEFAULT_TIMEZONE_CONFIG, EXTENSION_ENABLED_KEY, GEO_API_URLS, MANUAL_LOCATION_KEY, TIMEZONE_STORAGE_KEY, getExtensionEnabled } from './platform.js';
import { recordDiagnostic } from '../diagnostics.js';
import { attachedTabIds } from './sessions.js';
import { clearSpoofReady } from './site-navigation.js';
import { refreshDebuggerEnvironment } from './reconcile.js';

export { advanceGeoGeneration, updateGeolocation };

function parseGeoApiResponse(data) {
  if (!data || typeof data !== 'object' || data.success === false) return null;
  const source = data.location || data;
  const loc = typeof data.loc === 'string' ? data.loc.split(',') : [];
  const latitude = coordinateNumber(loc.length === 2 ? loc[0] : source.latitude);
  const longitude = coordinateNumber(loc.length === 2 ? loc[1] : source.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude)>90 || Math.abs(longitude)>180) return null;
  const timezone = typeof data.timezone === 'string' ? data.timezone : data.timezone?.id;
  try { if(timezone) new Intl.DateTimeFormat('en',{timeZone:timezone}); } catch { return null; }
  return {latitude, longitude, country: typeof data.country === 'string' ? data.country : (data.country?.name || data.country_name || 'N/A'), timezone:timezone || null,
    timezoneOffset: Number.isFinite(coordinateNumber(data.timezone?.offset)) ? -Number(data.timezone.offset)/60 : null};
}

// 出口位置变更通知：坐标漂移超 ~11km 或时区/国家变化时弹系统通知
function maybeNotifyLocationChange(oldLocation, newLocation) {
  if (!chrome.notifications || !oldLocation || !newLocation) return;
  const oldLat = Number(oldLocation.latitude);
  const oldLng = Number(oldLocation.longitude);
  const newLat = Number(newLocation.latitude);
  const newLng = Number(newLocation.longitude);
  if (!Number.isFinite(oldLat) || !Number.isFinite(newLat)) return;
  const moved = Math.abs(oldLat - newLat) >= 0.1 || Math.abs(oldLng - newLng) >= 0.1;
  const tzChanged = Boolean(oldLocation.timezone && newLocation.timezone
    && oldLocation.timezone !== newLocation.timezone);
  const countryChanged = Boolean(oldLocation.country && newLocation.country
    && oldLocation.country !== newLocation.country);
  if (!moved && !tzChanged && !countryChanged) return;
  try {
    chrome.notifications.create('geo-change-' + Date.now(), {
      type: 'basic',
      iconUrl: 'icon.png',
      title: '出口位置已变更',
      message: `${oldLocation.country || '?'} (${oldLocation.latitude}, ${oldLocation.longitude})\n→ ${newLocation.country || '?'} (${newLocation.latitude}, ${newLocation.longitude})`,
      priority: 1
    }, () => void chrome.runtime.lastError);
  } catch (error) {}
}

let geoFlight = null;
let geoGeneration = 0;
const GEO_TIMEOUT_MS = 8000;
async function fetchGeoLocation(apiUrl, timeout = GEO_TIMEOUT_MS) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      (async () => {const response = await fetch(apiUrl, {cache:'no-store', signal:controller.signal});
        if (!response.ok) throw Error('HTTP_ERROR');
        const parsed = parseGeoApiResponse(await response.json());
        if (!parsed) throw Error('INVALID_RESPONSE');
        return parsed;
      })(),
      new Promise((_, reject) => {timer=setTimeout(()=>{controller.abort();reject(Error('TIMEOUT'));},timeout);})
    ]);
  } finally { clearTimeout(timer); }
}
function updateGeolocation(forceUpdate = false) {
  // A forced join promotes a cached automatic check; real network flights are shared.
  if (geoFlight) {
    if (geoFlight.generation!==geoGeneration) return geoFlight.promise.then(()=>updateGeolocation(forceUpdate));
    geoFlight.force ||= forceUpdate;
    const shared=geoFlight.promise;
    return forceUpdate?shared.then(result=>result.cached?updateGeolocation(true):result):shared;
  }
  const flight = {force:forceUpdate, generation:geoGeneration};
  geoFlight = flight;
  flight.promise = (async () => {
    if (!await getExtensionEnabled()) return {ok:false, disabled:true};
    const data = await chrome.storage.local.get(['lastLocation','geoStatus',MANUAL_LOCATION_KEY,TIMEZONE_STORAGE_KEY]);
    const signature = JSON.stringify([data[MANUAL_LOCATION_KEY],data[TIMEZONE_STORAGE_KEY]]);
    const previous = data.geoStatus || {};
    if (!flight.force && previous.lastCheckedAt && Date.now()-Date.parse(previous.lastCheckedAt)<30*60*1000) return {ok:!previous.error, cached:true, location:data.lastLocation};
    const oldLocation = data.lastLocation;
    const manual = normalizeManualLocationConfig(data[MANUAL_LOCATION_KEY]);
    const tz = normalizeTimezoneConfig(data[TIMEZONE_STORAGE_KEY] || DEFAULT_TIMEZONE_CONFIG);
    let location, ipLocation, source, error = 'ALL_PROVIDERS_FAILED';
    if (manual.enabled && tz.mode==='manual' && tz.timezone) {
      location = {latitude:manual.latitude,longitude:manual.longitude,timezone:tz.timezone,timezoneOffset:null,country:'手动位置'};
      source='manual';
    } else {
      for (const url of GEO_API_URLS) {
        try {location=await fetchGeoLocation(url);source=new URL(url).hostname;break;}
        catch(e) {error=e.message==='TIMEOUT' ? 'TIMEOUT' : 'ALL_PROVIDERS_FAILED';}
      }
      ipLocation=location;
      if (location && manual.enabled) location={...location,latitude:manual.latitude,longitude:manual.longitude};
    }
    const latest=await chrome.storage.local.get([MANUAL_LOCATION_KEY,TIMEZONE_STORAGE_KEY,EXTENSION_ENABLED_KEY]);
    if (flight.generation!==geoGeneration || latest[EXTENSION_ENABLED_KEY]===false || signature!==JSON.stringify([latest[MANUAL_LOCATION_KEY],latest[TIMEZONE_STORAGE_KEY]])) return {ok:false,error:'SUPERSEDED'};
    const now=new Date().toISOString();
    if (!location) {
      await chrome.storage.local.set({geoStatus:{...previous,lastCheckedAt:now,error,stale:Boolean(oldLocation)},lastGeoError:error});
      await recordDiagnostic('geo',error);
      return {ok:false,error,location:oldLocation};
    }
    const unchanged=!!oldLocation && ['latitude','longitude','timezone'].every(k=>(oldLocation[k]??null)===(location[k]??null));
    await chrome.storage.local.set({...(ipLocation?{lastIPLocation:{...ipLocation,source,updateTime:now}}:{}),lastLocation:{...location,updateTime:now},lastGeoError:'',geoStatus:{source,lastCheckedAt:now,lastSuccessAt:now,error:null,stale:false}});
    if (!unchanged) {
      if (!manual.enabled) maybeNotifyLocationChange(oldLocation,location);
      for(const id of attachedTabIds)await clearSpoofReady(id);
      await refreshDebuggerEnvironment({reload:flight.force,respectSavedNavigation:true});
    }
    await recordDiagnostic('geo','SUCCESS');
    return {ok:true,location,unchanged};
  })().catch(()=>({ok:false,error:'UPDATE_FAILED'})).finally(()=>{if(geoFlight===flight)geoFlight=null;});
  return flight.promise;
}

function advanceGeoGeneration() { geoGeneration += 1; }
