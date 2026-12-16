import { recordDiagnostic } from '../diagnostics.js';
import { clearFallback, injectFallbackSpoof } from './fallback.js';
import { cancelTabReloads, captureReloadGuard, clearSpoofReady, hasSpoofReady, isTabBlocked, navigationStateByTab, reloadPendingTabs, requestSpoofReload, setTabBlocked } from './site-navigation.js';
import { DEBUGGER_PROTOCOL_VERSION, chromeCall, getExtensionEnabled } from './platform.js';
import { isAttachableUrl, isUrlInSiteScope } from './environment.js';
import { EnvironmentStore, getSiteScopeConfig } from './environment-store.js';
import { configureDebuggerSession, forgetNativeOverrides, hasOwnDebuggerSession, readNativeIdentity, verifySessionControlsUrl } from './native-commands.js';
import { ChildSessions, childSessionsByTab, syncExistingChild } from './child-sessions.js';
import { detachDirectWorkerTarget, directWorkerOwners, directlyAttachedWorkerTargets, ensureWorkerTargetScanner, stopWorkerTargetScannerIfIdle, waitForDirectWorkerTask, workerControlAllowed } from './workers.js';
import { noteAttachmentCleanup } from '../application.js';

export { sessionCounts, advanceAttachmentGeneration, attachedTabIds, attachingTabs, attachmentGeneration, attachmentOwners, clearDebuggerTabState, debuggerStateByTab, detachAllDebuggerTabs, detachDebuggerTab, ensureDebuggerAttached, nativeIdentityByTab, reconcilingTabs, setDebuggerState };

const attachedTabIds = new Set();
const attachingTabs = new Map();
let attachmentGeneration = 0;
const attachmentOwners = new Map();
const reconcilingTabs = new Map();

const nativeIdentityByTab = new Map();
const debuggerStateByTab = new Map();

const BADGE_STYLES = {
  attached: { text: 'ON', color: '#2e7d32' },
  attaching: { text: '…', color: '#6f6f6f' },
  detached: { text: 'OFF', color: '#6f6f6f' },
  restricted: { text: 'JS', color: '#916209' },
  excluded: { text: '', color: '#6f6f6f' },
  unsupported: { text: '', color: '#6f6f6f' },
  blocked: { text: '!', color: '#c62828' },
  error: { text: '!', color: '#c62828' }
};

function updateActionBadge(tabId, status) {
  if (!chrome.action || !chrome.action.setBadgeText || !Number.isInteger(tabId)) return;
  const style = BADGE_STYLES[status] || { text: '', color: '#6f6f6f' };
  try {
    chrome.action.setBadgeText({ tabId, text: style.text }, () => void chrome.runtime.lastError);
    if (style.text) {
      chrome.action.setBadgeBackgroundColor({ tabId, color: style.color }, () => void chrome.runtime.lastError);
    }
  } catch (error) {}
}

function setDebuggerState(tabId, status, message = '', failures = []) {
  recordDiagnostic('environment', status).catch(()=>{});
  const state = {
    status,
    failures: [...failures],
    message,
    updatedAt: new Date().toISOString()
  };
  const previous = debuggerStateByTab.get(tabId);
  debuggerStateByTab.set(tabId, state);
  updateActionBadge(tabId, status);

  // Invalidation only: no URL/history or probe, and timestamp-only writes are silent.
  if (previous?.status !== status || previous?.message !== message || JSON.stringify(previous?.failures)!==JSON.stringify(failures)) {
    try {
      const sent = chrome.runtime.sendMessage({action:'environmentStateChanged',tabId},()=>{void chrome.runtime.lastError;});
      if (sent?.catch) sent.catch(()=>{});
    } catch {/* A closed/no sidebar must never break debugger lifecycle. */}
  }
  return state;
}

async function ensureDebuggerAttached(tabId, options = {}) {
  const generation = attachmentGeneration;
  let owner = {};
  let attachmentUrl=options.url || navigationStateByTab.get(tabId)?.url;
  const currentAttachment = () => !owner.revoked && generation === attachmentGeneration && (!navigationStateByTab.has(tabId) || !attachmentUrl || navigationStateByTab.get(tabId).url===attachmentUrl);
  const checkAttachment = () => { if (!currentAttachment()) throw Object.assign(Error('附加任务已过期'), {staleAttachment:true}); };
  const isCurrent = captureReloadGuard(tabId);
  if (attachingTabs.has(tabId)) {
    const existing = attachingTabs.get(tabId);
    if (existing.generation !== generation) {
      await existing; // Never let old cleanup race a newer native session.
      if (!currentAttachment() || !await getExtensionEnabled()) return {status:'stale',message:'附加任务已过期'};
      return ensureDebuggerAttached(tabId, options);
    }
    if (!options.forceReload) return existing;
    // A manual click joining automatic setup must retain its explicit intent.
    const tab = await chrome.tabs.get(tabId);
    const expectedUrl = options.url || tab.pendingUrl || tab.url;
    const state = await existing;
    if (state.status === 'attached' && !state.failures?.length) await requestSpoofReload(tabId, expectedUrl, isCurrent);
    return state;
  }

  let ownsSession = false;
  const task = (async () => {
    if (!await getExtensionEnabled()) return {status:'stale',message:'扩展未启用'};
    checkAttachment();
    if (await isTabBlocked(tabId) && !options.force) {
      return setDebuggerState(tabId, 'blocked', '调试会话已被用户或 DevTools 断开');
    }

    const tab = await chrome.tabs.get(tabId);
    const targetUrl = options.url || tab.pendingUrl || tab.url;
    attachmentUrl=targetUrl;
    // pendingUrl names a future navigation, not the document receiving tabId commands.
    if (tab.url!==targetUrl || (tab.pendingUrl && tab.pendingUrl!==tab.url))return {status:'stale',message:'目标文档尚未确认，等待提交后接管'};
    if (!isAttachableUrl(targetUrl)) {
      return setDebuggerState(tabId, 'unsupported', '当前页面不支持统一环境模式');
    }
    const siteScope = options.siteScope || await getSiteScopeConfig();
    if (!isUrlInSiteScope(targetUrl, siteScope)) {
      return setDebuggerState(tabId, 'excluded', '当前域名未启用隐藏');
    }

    checkAttachment();
    setDebuggerState(tabId, 'attaching', '正在附加统一环境');
    let alreadyAttached = attachedTabIds.has(tabId) || await hasOwnDebuggerSession(tabId);
    let recoveredFromWrongTarget = false;
    if (alreadyAttached && !(await verifySessionControlsUrl(tabId, targetUrl))) {
      // 会话挂错了 target（预渲染/过期目标）：脱离后重挂，否则伪装作用在不可见页面上
      console.warn(`Tab ${tabId}: existing debugger session controls wrong target, re-attaching`);
      try { await chromeCall(chrome.debugger.detach.bind(chrome.debugger), { tabId }); } catch (staleDetachError) {}
      alreadyAttached = false;
      recoveredFromWrongTarget = true;
      await clearSpoofReady(tabId);
    }
    checkAttachment();
    if (alreadyAttached && attachmentOwners.get(tabId)?.configured) owner = attachmentOwners.get(tabId);
    owner.generation = generation;
    attachmentOwners.set(tabId, owner);
    ownsSession = alreadyAttached;
    if (!alreadyAttached) {
      await chromeCall(chrome.debugger.attach.bind(chrome.debugger), { tabId }, DEBUGGER_PROTOCOL_VERSION);
      ownsSession = true;
      checkAttachment();
    }

    checkAttachment();
    attachedTabIds.add(tabId);
    setTabBlocked(tabId, false).catch(() => {});
    ChildSessions.ensure(tabId);

    const session = { tabId };
    const identity = await readNativeIdentity(tabId, session);
    const latestTab=await chrome.tabs.get(tabId);
    if(latestTab.url!==targetUrl || (latestTab.pendingUrl && latestTab.pendingUrl!==targetUrl))throw Object.assign(Error('目标地址已变化'),{staleAttachment:true});
    const {profile,active:inCurrentScope,snapshot} = await EnvironmentStore.forUrl(targetUrl);
    const controlsDocument = await verifySessionControlsUrl(tabId,targetUrl);
    const configuringTab=await chrome.tabs.get(tabId);
    if(configuringTab.url!==targetUrl || (configuringTab.pendingUrl && configuringTab.pendingUrl!==targetUrl) || !inCurrentScope)throw Object.assign(Error('目标地址或范围已变化'),{staleAttachment:true});
    checkAttachment();
    if (!controlsDocument) {
      // Even a successful initial tabId attach can address an old/prerender target.
      // Keep native ownership, but do not configure it or claim first-load proof.
      await clearSpoofReady(tabId);
      if (options.forceReload === true) await requestSpoofReload(tabId,targetUrl,isCurrent);
      return setDebuggerState(tabId,'stale','目标文档尚未确认，等待导航或主动应用');
    }
    const failures = await configureDebuggerSession(session, profile, identity, {fresh:!alreadyAttached,isCurrent:currentAttachment});
    checkAttachment();
    // Existing subtargets survive a save-only commit. Synchronize them too;
    // attachment of the main page alone says nothing about their capabilities.
    for (const sessionId of [...(childSessionsByTab.get(tabId) || [])]) {
      const childFailures = await syncExistingChild(tabId,sessionId,profile,identity,currentAttachment);
      failures.push(...childFailures.map(message => `child ${sessionId}: ${message}`));
      checkAttachment();
    }
    for (const [targetId, workerOwner] of directWorkerOwners) {
      if (workerOwner.tabId !== tabId || !await workerControlAllowed() || !isUrlInSiteScope(workerOwner.url,snapshot.siteScopeConfig)) continue;
      checkAttachment();
      if (workerOwner.cancelled) {
        if (workerOwner.terminalEvidence === true) continue;
        if (options.force) {
          try { await detachDirectWorkerTarget(targetId, workerOwner, {retry:true}); }
          catch (error) { failures.push(`worker ${targetId}: ${error.message}`); }
        } else failures.push(`worker ${targetId}: ${workerOwner.cleanupError?.message || '配置已取消，原生清理待完成'}`);
        continue;
      }
      const workerProfile = EnvironmentStore.resolve(snapshot,workerOwner.url).profile;
      checkAttachment();
      if (directWorkerOwners.get(targetId) !== workerOwner) continue;
      try {
        const workerFailures = await waitForDirectWorkerTask(workerOwner, configureDebuggerSession({targetId}, workerProfile, identity, {autoAttach:false,targetType:'worker',isCurrent:()=>currentAttachment()&&!workerOwner.cancelled&&directWorkerOwners.get(targetId)===workerOwner}));
        failures.push(...workerFailures.map(message => `worker ${targetId}: ${message}`));
      } catch (error) { if (!workerOwner.terminalEvidence) failures.push(`worker ${targetId}: ${workerOwner.cleanupError?.message || error.message}`); }
      checkAttachment();
    }
    if (failures.length) {
      console.warn(`Environment setup warnings for tab ${tabId}:`, failures.join(' | '));
    }

    if (!await clearFallback(tabId)) failures.push("网页脚本未确认撤销，请刷新本页");
    checkAttachment();
    const state = setDebuggerState(
      tabId,
      'attached',
      failures.length ? `已附加，部分子能力不可用: ${failures.join(' | ')}` : '统一环境已附加',
      failures
    );
    owner.configured = !failures.length;owner.url = targetUrl;
    if(failures.length)await clearSpoofReady(tabId);
    await ensureWorkerTargetScanner();

    // Automatic recovery respects ready markers; explicit manual repair forces
    // one safe reload. Both share deferred intent and the in-flight fuse.
    const spoofStillReady = !recoveredFromWrongTarget && await hasSpoofReady(tabId, targetUrl);
    if (!failures.length && options.forceReload === true && !reloadPendingTabs.has(tabId)) {
      await requestSpoofReload(tabId, targetUrl, isCurrent);
    } else if (spoofStillReady && !alreadyAttached) {
      console.info(`Tab ${tabId}: debugger session restored without reload (spoof-ready marker valid)`);
    }

    return state;
  })().catch(async (error) => {
    if (!currentAttachment() || error.staleAttachment) {
      if (ownsSession && attachmentOwners.get(tabId) === owner) {
        await detachDebuggerTab(tabId);
        attachmentOwners.delete(tabId);
      }
      await noteAttachmentCleanup(tabId);
      return {status:'stale',message:'附加任务已过期'};
    }
    if(!ownsSession&&attachmentOwners.get(tabId)===owner){
      attachmentOwners.delete(tabId);
      attachedTabIds.delete(tabId);
      ChildSessions.clear(tabId);
      nativeIdentityByTab.delete(tabId);
      forgetNativeOverrides({tabId});
    }
    const message = error && error.message ? error.message : String(error);
    if (/^no tab(?: with id)?\b/i.test(message)) {
      clearDebuggerTabState(tabId);
      debuggerStateByTab.delete(tabId);
      return {status:'stale',message:'标签页已关闭'};
    }
    if (/chrome-extension:\/\/|cannot access|not allowed/i.test(message)) {
      // An access denial is not evidence about a particular third-party extension.
      // Do not enumerate extension URLs or inspect every document for identifiers.
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!currentAttachment() || !tab || tab.url !== attachmentUrl ||
          (tab.pendingUrl && tab.pendingUrl !== tab.url)) {
        return {status:'stale', message:'网页已切换，请重新检测'};
      }
      const fallback = isAttachableUrl(tab.url) && await injectFallbackSpoof(tabId,tab.url);
      if (!currentAttachment()) return {status:'stale',message:'网页已切换，请重新检测'};
      return setDebuggerState(tabId, 'restricted', fallback
        ? '浏览器限制了调试连接，已启用脚本回退。请检测当前网页。'
        : '浏览器限制了调试连接，未确认当前网页的环境。');
    }
    if (/another debugger|already attached/i.test(message)) {
      setTabBlocked(tabId, true).catch(() => {});
    }
    return setDebuggerState(tabId, 'error', message);
  }).finally(() => {
    if (attachingTabs.get(tabId) === task) attachingTabs.delete(tabId);
  });

  task.generation = generation;
  attachingTabs.set(tabId, task);
  return task;
}

function clearDebuggerTabState(tabId) {
  forgetNativeOverrides({tabId});
  // Root first-load proof is not the independent Worker cleanup ledger.
  const owner = attachmentOwners.get(tabId);
  if (owner) {
    owner.configured = false;
    owner.revoked = true;
    attachmentOwners.delete(tabId);
  }
  const navigation = navigationStateByTab.get(tabId);
  if (navigation) navigation.controlled = false;
  clearSpoofReady(tabId).catch(() => {});
  cancelTabReloads(tabId);
  attachedTabIds.delete(tabId);
  ChildSessions.clear(tabId);
  nativeIdentityByTab.delete(tabId);
  for (const [targetId, ownerTabId] of directlyAttachedWorkerTargets) {
    if (ownerTabId === tabId) {
      const owner = directWorkerOwners.get(targetId);
      if (owner?.terminalEvidence) continue;
      detachDirectWorkerTarget(targetId, owner).catch(error => {
        if (directWorkerOwners.get(targetId) === owner && !owner.terminalEvidence) setDebuggerState(tabId,'error',error.message);
      });
    }
  }
  stopWorkerTargetScannerIfIdle();
}

async function detachDebuggerTab(tabId, options = {}) {
  const failures = [];
  for (const [targetId, ownerTabId] of directlyAttachedWorkerTargets) {
    if (ownerTabId === tabId) {
      const owner = directWorkerOwners.get(targetId);
      if (owner?.terminalEvidence) continue;
      try { await detachDirectWorkerTarget(targetId, owner, {retry:options.retryWorkers !== false}); }
      catch (error) { if (!owner?.terminalEvidence) failures.push(error); }
    }
  }
  try {
    if (attachedTabIds.has(tabId) || await hasOwnDebuggerSession(tabId)) {
      await chromeCall(chrome.debugger.detach.bind(chrome.debugger), { tabId });
    }
  } catch (error) {
    if (!/not attached|no tab/i.test(error.message)) {
      setDebuggerState(tabId,'error',error.message);
      throw error; // Do not discard ownership of a session the browser refused to release.
    }
  }
  clearDebuggerTabState(tabId);
  await clearSpoofReady(tabId);
  if (failures.length) {
    setDebuggerState(tabId,'error',failures.map(error=>error.message).join(' | '));
    throw failures[0];
  }
  setDebuggerState(tabId, 'detached', '统一环境未附加');
}

async function detachAllDebuggerTabs() {
  const failures = [];
  for (const targetId of [...directlyAttachedWorkerTargets.keys()]) {
    const owner = directWorkerOwners.get(targetId);
    if (owner?.terminalEvidence) continue;
    try { await detachDirectWorkerTarget(targetId, owner, {retry:true}); }
    catch (error) { if (!owner?.terminalEvidence) failures.push(error); }
  }
  for (const tabId of [...attachedTabIds]) {
    try { await detachDebuggerTab(tabId, {retryWorkers:false}); }
    catch (error) { failures.push(error); }
  }
  stopWorkerTargetScannerIfIdle();
  if (failures.length) throw failures[0];
}

function advanceAttachmentGeneration() { attachmentGeneration += 1; }

function sessionCounts() {
  return {connections: attachedTabIds.size, attaching: attachingTabs.size, owners: attachmentOwners.size, identities: nativeIdentityByTab.size, reconciling: reconcilingTabs.size};
}
