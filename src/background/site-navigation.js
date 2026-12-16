import { getExtensionEnabled } from './platform.js';
import { getSiteScopeConfig, isTabUrlInSiteScope } from './environment-store.js';
import { hostnameOf, isAttachableUrl, isUrlInSiteScope } from './environment.js';
import { noteApplicationReload } from '../application.js';
import { attachedTabIds, attachingTabs, attachmentGeneration, attachmentOwners, setDebuggerState } from './sessions.js';
import { verifySessionControlsUrl } from './native-commands.js';
import { reconcileTabEnvironment } from './reconcile.js';

export { navigationCounts, advanceReloadGeneration, cancelTabReloads, captureReloadGuard, clearSpoofReady, earlyTabNavigation, hasSpoofReady, isTabBlocked, navigationStateByTab, observeNavigation, pendingNativeReloadTabs, pendingSpoofReloadTabs, reloadPendingTabs, reloadTabIfCommitted, requestSpoofReload, setSpoofReady, setTabBlocked, verifyNavigationProof };

const pendingNativeReloadTabs = new Map(); // tabId -> exact expected URL
const pendingSpoofReloadTabs = new Map(); // required reload, waiting for committed document
const reloadPendingTabs = new Set(); // v1.9.2：已发起 reload 的 tab 保险丝，加载完成前不重复触发刷新

// v1.9.1：「页面已在伪装环境下加载」标记持久化到 chrome.storage.session（浏览器会话级）。
// 修复痛点：MV3 Service Worker 闲置约 30s 被 Chrome 回收后，debugger 会话被剥离、
// 内存状态清零，切回 tab 时会被当作「首次附加」而强制 reload（丢登录态/表单）。
// 有此标记且 URL 未变的 tab，恢复性重挂时静默接管、不再刷新。
const SPOOF_READY_KEY = 'spoofReadyTabs';
let spoofReadyCache = null;
let spoofReadyQueue = Promise.resolve();

async function loadSpoofReadyCache() {
  if (spoofReadyCache) return spoofReadyCache;
  try {
    const data = await chrome.storage.session.get(SPOOF_READY_KEY);
    spoofReadyCache = data[SPOOF_READY_KEY] || {};
  } catch (error) {
    spoofReadyCache = {};
  }
  return spoofReadyCache;
}

function persistSpoofReady() {
  // 写入串行化防并发 lost update；cache 由调用方就地改完后落盘
  const task = spoofReadyQueue.catch(() => {}).then(async () => {
    try {
      await chrome.storage.session.set({ [SPOOF_READY_KEY]: spoofReadyCache });
    } catch (error) {}
  });
  spoofReadyQueue = task;
  return task;
}

async function hasSpoofReady(tabId, url) {
  const map = await loadSpoofReadyCache();
  const entry = map[tabId];
  if (!entry || entry.proofVersion !== 2) return false;
  // 同 origin 即视为伪装仍有效：SPA 的 pushState 换路由不重跑加载期 JS，
  // 页面上下文里缓存的伪装值继续有效，无需 reload
  try {
    return new URL(entry.url).origin === new URL(url).origin;
  } catch (error) {
    return entry.url === url;
  }
}

async function setSpoofReady(tabId, url, isCurrent=()=>true) {
  const map = await loadSpoofReadyCache();
  if(!isCurrent())return;
  map[tabId] = { url, ts: Date.now(), proofVersion:2 };
  return persistSpoofReady();
}

async function clearSpoofReady(tabId, isCurrent=()=>true) {
  const map = await loadSpoofReadyCache();
  if(!isCurrent())return;
  delete map[tabId];
  return persistSpoofReady();
}

// v1.9.2：「用户点了调试黄条的取消」封锁持久化到 chrome.storage.session。
// 内存态时 SW 一死封锁就忘，下个 onActivated 又 attach、黄条又弹，循环骚扰。
const BLOCKED_TABS_KEY = 'blockedTabs';
let blockedTabsCache = null;

async function loadBlockedTabs() {
  if (blockedTabsCache) return blockedTabsCache;
  try {
    const data = await chrome.storage.session.get(BLOCKED_TABS_KEY);
    blockedTabsCache = new Set(data[BLOCKED_TABS_KEY] || []);
  } catch (error) {
    blockedTabsCache = new Set();
  }
  return blockedTabsCache;
}

async function isTabBlocked(tabId) {
  return (await loadBlockedTabs()).has(tabId);
}

async function setTabBlocked(tabId, blocked) {
  const set = await loadBlockedTabs();
  if (blocked) set.add(tabId); else set.delete(tabId);
  try {
    await chrome.storage.session.set({ [BLOCKED_TABS_KEY]: [...set] });
  } catch (error) {}
}

// Origin navigation guard: reload cannot specify a URL, so validate the committed document.
async function reloadTabIfCommitted(tabId, expectedUrl = null, options = {}) {
  const isCurrent = options.isCurrent || captureReloadGuard(tabId);
  await chrome.tabs.get(tabId); // Confirm tab exists before asynchronous policy lookups.
  if (!await getExtensionEnabled()) return false;
  const siteScope = await getSiteScopeConfig();
  const tab = await chrome.tabs.get(tabId); // Last async boundary: never reload a stale snapshot.
  const targetUrl = tab.pendingUrl || tab.url || '';
  const inScope = isUrlInSiteScope(targetUrl, siteScope);
  if (!isCurrent() || (options.native ? inScope : !inScope)) return false;
  if (expectedUrl && targetUrl !== expectedUrl) return false;
  const committedUrl = tab.url || '';
  if (tab.status !== 'complete' || (tab.pendingUrl && tab.pendingUrl !== committedUrl)) {
    if (options.onDeferred) options.onDeferred();
    return false;
  }
  if (!isAttachableUrl(committedUrl)) return false;
  if (expectedUrl && committedUrl !== expectedUrl) return false;
  try{await chrome.tabs.reload(tabId);}catch(error){await noteApplicationReload(tabId,expectedUrl,'failed','RELOAD_FAILED');throw error;}
  await noteApplicationReload(tabId,expectedUrl,'reload-requested','RELOAD_REQUESTED');
  return true;
}

let reloadGeneration = 0;
// Compare token identity, never a recycled counter. Cancellation drops the key.
const tabReloadTokens = new Map();
function captureReloadGuard(tabId) {
  const generation = reloadGeneration;
  const token = tabReloadTokens.get(tabId) || Symbol();
  tabReloadTokens.set(tabId, token);
  return () => generation === reloadGeneration && token === tabReloadTokens.get(tabId);
}

function cancelTabReloads(tabId) {
  tabReloadTokens.delete(tabId);
  pendingSpoofReloadTabs.delete(tabId);
  pendingNativeReloadTabs.delete(tabId);
  reloadPendingTabs.delete(tabId);
}

async function requestSpoofReload(tabId, expectedUrl, isCurrent = captureReloadGuard(tabId)) {
  if (!isCurrent() || reloadPendingTabs.has(tabId)) return false;
  pendingSpoofReloadTabs.set(tabId, expectedUrl);
  reloadPendingTabs.add(tabId);
  let reloaded = false;
  let deferred = false;
  try {
    await clearSpoofReady(tabId);
    reloaded = await reloadTabIfCommitted(tabId, expectedUrl, { isCurrent, onDeferred: () => { deferred = true; } });
    if (reloaded) pendingSpoofReloadTabs.delete(tabId);
    return reloaded;
  } catch (error) {
    pendingSpoofReloadTabs.delete(tabId);
    throw error;
  } finally {
    if (!deferred) pendingSpoofReloadTabs.delete(tabId);
    if (!reloaded) reloadPendingTabs.delete(tabId);
  }
}

// Early notifications are non-blocking: neither event guarantees first-script coverage.
const navigationStateByTab = new Map();
function observeNavigation(tabId,url,newNavigation=false){
  const previous=navigationStateByTab.get(tabId);
  if(previous?.url===url&&!newNavigation)return previous;
  const owner=attachmentOwners.get(tabId);
  const state={url,owner,controlled:attachedTabIds.has(tabId)&&!!owner?.configured&&!attachingTabs.has(tabId)&&hostnameOf(owner.url)===hostnameOf(url)};
  navigationStateByTab.set(tabId,state);
  if(previous?.url!==url){const expected=pendingSpoofReloadTabs.get(tabId)||pendingNativeReloadTabs.get(tabId);if(expected&&expected!==url)cancelTabReloads(tabId);}
  return state;
}
async function verifyNavigationProof(tabId,navigation,current){
  const owner=navigation?.owner;
  const live=()=>current()&&navigation.controlled&&!!owner?.configured&&owner.generation===attachmentGeneration&&attachmentOwners.get(tabId)===owner&&attachedTabIds.has(tabId);
  if(!live() || !await verifySessionControlsUrl(tabId,navigation.url))return false;
  if(!await getExtensionEnabled() || !await isTabUrlInSiteScope(navigation.url))return false;
  const tab=await chrome.tabs.get(tabId);
  return live()&&tab.url===navigation.url&&(!tab.pendingUrl||tab.pendingUrl===tab.url);
}
function earlyTabNavigation(tabId,url,newNavigation=false){
  if(!Number.isInteger(tabId)||!isAttachableUrl(url))return;
  const navigation=observeNavigation(tabId,url,newNavigation);
  const reloadGuard=captureReloadGuard(tabId);
  const current=()=>navigationStateByTab.get(tabId)===navigation&&reloadGuard();
  (async()=>{
    if(!await getExtensionEnabled())return;
    const tab=await chrome.tabs.get(tabId);
    if(navigationStateByTab.get(tabId)!==navigation||(tab.pendingUrl||tab.url)!==url)return;
    await clearSpoofReady(tabId,current);
    const controlled=await verifyNavigationProof(tabId,navigation,current);
    const latest=await chrome.tabs.get(tabId);
    if(!current()||(latest.pendingUrl||latest.url)!==url)return;
    if(controlled)await setSpoofReady(tabId,url,()=>current()&&navigation.controlled&&navigation.owner?.configured&&attachmentOwners.get(tabId)===navigation.owner&&attachedTabIds.has(tabId));
    else await clearSpoofReady(tabId,current);
    if(!current())return;
    await reconcileTabEnvironment(tabId,url,{reloadOnAttach:false,reloadOnDetach:false});
  })().catch(error=>{if(navigationStateByTab.get(tabId)===navigation)setDebuggerState(tabId,'error',error.message);});
}

function advanceReloadGeneration() { reloadGeneration += 1; }

function navigationCounts() {
  return {reloadGuards: tabReloadTokens.size, pendingReloads: pendingSpoofReloadTabs.size + pendingNativeReloadTabs.size + reloadPendingTabs.size};
}
