import { updateGeolocation } from './location.js';
import { getExtensionState } from './lifecycle.js';
import { getEnvironmentStatus } from './session-status.js';
import { getLanguageConfig, getManualLocationConfig, getSiteScopeConfig, getTimezoneState } from './environment-store.js';
import { getWebRtcState } from './webrtc.js';
import { setTabBlocked } from './site-navigation.js';
import { ensureDebuggerAttached } from './sessions.js';
import { handleTimezoneMessage } from '../timezone-runtime.js';
import { acceptFrameChange, fallbackSpoofTabs } from './fallback.js';
import { reconcileTabEnvironment } from './reconcile.js';
import { getExtensionEnabled } from './platform.js';
import { handleV2 } from '../service.js';

// Legacy readers and explicit repair only. All preference writes require v2 revision checks.
const legacyOperations = new Map([
  ['manualUpdate', async () => ({geo:await updateGeolocation(true)})],
  ['getExtensionState', async () => ({state:await getExtensionState()})],
  ['getEnvironmentStatus', async r => ({state:await getEnvironmentStatus(Number(r.tabId))})],
  ['getSiteScopeConfig', async () => ({config:await getSiteScopeConfig()})],
  ['getExcludedDomains', async () => ({domains:(await getSiteScopeConfig()).excludedDomains})],
  ['getLanguageConfig', async () => ({config:await getLanguageConfig()})],
  ['getTimezoneConfig', async () => ({state:await getTimezoneState()})],
  ['getManualLocation', async () => ({config:await getManualLocationConfig()})],
  ['getWebRtcConfig', async () => ({state:await getWebRtcState()})],
  ['attachEnvironmentTab', async request => {
    const tabId = Number(request.tabId);
    if (!Number.isInteger(tabId)) throw Error('未找到当前标签页');
    await setTabBlocked(tabId, false);
    await ensureDebuggerAttached(tabId, {force:true, reloadOnAttach:true, forceReload:true});
    return {state:await getEnvironmentStatus(tabId)};
  }]
]);

function respondWithFailure(error) {
  const reply = {status:'error', message:error.message};
  if (error.saved === true) Object.assign(reply, {
    saved:true, revision:error.revision, pendingApplication:error.pendingApplication
  });
  return reply;
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (!request || typeof request.action !== 'string') return false;
  if (request.action === 'fallbackFrameChange') {
    if(!acceptFrameChange(sender))return false;
    const id=sender.tab.id,url=sender.url;
    (async()=>{
      if(!await getExtensionEnabled())return;
      const tab=await chrome.tabs.get(id);
      if(tab.url!==url||tab.pendingUrl||fallbackSpoofTabs.get(id)!==url)return;
      await reconcileTabEnvironment(id,url,{reloadOnAttach:false,reloadOnDetach:false,skipHeaderSync:true});
    })().then(()=>respond({}),()=>respond({}));
    return true;
  }
  if (handleTimezoneMessage(request, sender, respond)) return true;

  if ((sender.id && sender.id !== chrome.runtime.id) ||
      (sender.url && !sender.url.startsWith(chrome.runtime.getURL(''))) ||
      (sender.tab && !sender.url)) {
    respond({status:'error', message:'仅扩展界面可操作'});
    return false;
  }
  if (request.action.startsWith('set')) {
    respond({status:'error', message:'请使用2.0设置界面（需要配置版本）'});
    return false;
  }
  const execute = request.action === 'v2' ? handleV2 : legacyOperations.get(request.action);
  if (!execute) return false;
  execute(request).then(
    result => respond({status:'ok', ...result}),
    error => respond(respondWithFailure(error))
  );
  return true;
});
