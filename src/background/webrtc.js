import { DEFAULT_WEBRTC_CONFIG, EXTENSION_ENABLED_KEY, WEBRTC_POLICY_VALUES, WEBRTC_STORAGE_KEY, chromeCall } from './platform.js';

export { readWebRtcControl, applyWebRtcSettings, getWebRtcState, normalizeWebRtcConfig, setWebRtcPolicyValue };

function normalizeWebRtcConfig(config = {}) {
  return { globalMode: ['strict','compatible'].includes(config?.globalMode) ? config.globalMode : 'off' };
}

async function readWebRtcControl(){
 const checkedAt=new Date().toISOString(),empty={checkedAt,policy:null,levelOfControl:null,available:false};
 const setting=chrome.privacy?.network?.webRTCIPHandlingPolicy;
 if(typeof setting?.get!=='function')return {...empty,error:'WEBRTC_CONTROL_UNAVAILABLE'};
 try{
  const value=await new Promise((resolve,reject)=>setting.get({incognito:false},details=>{const error=chrome.runtime.lastError;if(error)reject(Error(error.message));else resolve(details);}));
  const levels=['not_controllable','controlled_by_other_extensions','controllable_by_this_extension','controlled_by_this_extension'];
  if(!value||typeof value.value!=='string'||!levels.includes(value.levelOfControl))return {...empty,error:'WEBRTC_CONTROL_INVALID_RESPONSE'};
  return {checkedAt,policy:value.value,levelOfControl:value.levelOfControl,available:true};
 }catch(error){return {...empty,error:'WEBRTC_CONTROL_READ_FAILED'};}
}

async function setWebRtcPolicyValue(value) {
  const setting = chrome.privacy?.network?.webRTCIPHandlingPolicy;
  const before = await readWebRtcControl();
  if (!before.available) throw Error(before.error);
  if (value) {
    if (['controlled_by_other_extensions','not_controllable'].includes(before.levelOfControl)) return before;
    if (before.levelOfControl === 'controlled_by_this_extension' && before.policy === value) return before;
    await chromeCall(setting.set.bind(setting), { value, scope: 'regular' });
  } else {
    // Clear our own preference even when masked by a higher priority extension.
    await chromeCall(setting.clear.bind(setting), { scope: 'regular' });
  }
  const after = await readWebRtcControl();
  if (!after.available) throw Error(after.error);
  const ours = after.levelOfControl === 'controlled_by_this_extension';
  if (value && ['controlled_by_other_extensions','not_controllable'].includes(after.levelOfControl)) return after;
  if (value ? !ours || after.policy !== value : ours) throw Error('WEBRTC_VERIFY_FAILED');
  return after;
}

async function getWebRtcConfig() {
  const data = await chrome.storage.local.get(WEBRTC_STORAGE_KEY);
  return normalizeWebRtcConfig(data[WEBRTC_STORAGE_KEY] || DEFAULT_WEBRTC_CONFIG);
}

async function getWebRtcState() {
  const config = await getWebRtcConfig();
  const control = await readWebRtcControl();
  return { config, effectivePolicy:control.policy, control };
}

async function applyWebRtcSettings() {
  const data = await chrome.storage.local.get([WEBRTC_STORAGE_KEY, EXTENSION_ENABLED_KEY]);
  // Older installations could own strict mode without a saved preference.
  if (!data[WEBRTC_STORAGE_KEY] && data[EXTENSION_ENABLED_KEY] !== false) {
    const prior = await readWebRtcControl();
    if (prior.levelOfControl === 'controlled_by_this_extension' && prior.policy === WEBRTC_POLICY_VALUES.strict) {
      data[WEBRTC_STORAGE_KEY] = {globalMode:'strict'};
      await chrome.storage.local.set({[WEBRTC_STORAGE_KEY]:data[WEBRTC_STORAGE_KEY]});
    }
  }
  const config = normalizeWebRtcConfig(data[WEBRTC_STORAGE_KEY] || DEFAULT_WEBRTC_CONFIG);
  const requested = data[EXTENSION_ENABLED_KEY] === false ? null : WEBRTC_POLICY_VALUES[config.globalMode];
  const control = await setWebRtcPolicyValue(requested);
  const blocked = !!requested && control.levelOfControl !== 'controlled_by_this_extension';
  return { config, control, blocked, effectivePolicy: blocked ? null : requested };
}
