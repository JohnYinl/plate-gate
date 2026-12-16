import { cancelDirectWorkerTask, convergeTerminalWorkerCleanup, detachDirectWorkerTarget, directWorkerOwners, directlyAttachedWorkerTargets, notifyWorkerCleanup, scanUnattachedWorkerTargets, setWorkerCleanupFailure, workerTargetScanFlight } from './workers.js';
import { attachedTabIds, clearDebuggerTabState, debuggerStateByTab, setDebuggerState } from './sessions.js';
import { ChildSessions, childSessionsByTab, childTargetTypesByTab, debuggerSendCommand } from './child-sessions.js';
import { EnvironmentStore } from './environment-store.js';
import { browserTrustRestriction, configureDebuggerSession, forgetNativeOverrides, readNativeIdentity } from './native-commands.js';
import { queueConfiguration, readConfiguration } from '../configuration.js';
import { reloadPendingTabs, setTabBlocked } from './site-navigation.js';
import { getExtensionEnabled } from './platform.js';
import { isAttachableUrl } from './environment.js';
import { reconcileTabEnvironment } from './reconcile.js';

chrome.debugger.onEvent.addListener((source, method, params) => {
  // SharedWorker death can leave native commands pending and detach refused.
  // Cancel the task, retain ownership; only a real lifecycle change permits retry.
  if (source?.targetId && ['Inspector.targetCrashed','Inspector.targetReloadedAfterCrash'].includes(method)) {
    const owner = directWorkerOwners.get(source.targetId);
    const crashed = method === 'Inspector.targetCrashed';
    const lifecycle = crashed ? 'crashed' : 'ready';
    if (owner && owner.lifecycle !== lifecycle && (crashed || owner.cancelled)) {
      owner.lifecycle = lifecycle;
      owner.terminalEvidence = crashed;
      const version = owner.lifecycleVersion = (owner.lifecycleVersion || 0) + 1;
      const current = () => directWorkerOwners.get(source.targetId) === owner && owner.lifecycleVersion === version;
      notifyWorkerCleanup(owner.tabId);
      if (crashed) convergeTerminalWorkerCleanup(source.targetId,owner).catch(error=>console.warn('Worker cleanup convergence failed:',error.message));
      (async () => {
        // Ready is a new lifetime. Join the previous native operation, then
        // release its retained owner before allowing the scanner to reacquire.
        if (!crashed && owner.cleanup) {
          try { await owner.cleanup; } catch {}
          if (!current() && directWorkerOwners.has(source.targetId)) return;
        }
        if (current()) await detachDirectWorkerTarget(source.targetId, owner, {retry:!crashed});
        if (!crashed && !directWorkerOwners.has(source.targetId)) {
          if (workerTargetScanFlight) await workerTargetScanFlight;
          return scanUnattachedWorkerTargets();
        }
      })().catch(error => {
        if (current() && !owner.terminalEvidence) setWorkerCleanupFailure(owner,error);
      });
    }
    return;
  }
  const tabId = source && source.tabId;
  if (!Number.isInteger(tabId)) return;

  if (method === 'Target.attachedToTarget' && params && params.sessionId) {
    // CDP source identifies the actual parent flat session. A newborn OOPIF can
    // have no committed URL while paused; that alone does not make it foreign.
    // Native flat clients retain the root extension's frame/SiteURL restrictions.
    const childTargetUrl = String((params.targetInfo && params.targetInfo.url) || '');
    const knownParent = attachedTabIds.has(tabId) && (!source.sessionId ||
      (childSessionsByTab.get(tabId)?.has(source.sessionId) &&
       ['iframe', 'worker'].includes(childTargetTypesByTab.get(tabId)?.get(source.sessionId))));
    const newbornFrame = knownParent && params.targetInfo?.type === 'iframe' &&
      childTargetUrl === '' && params.waitingForDebugger === true && !params.targetInfo?.extensionId;
    const inheritedWorker = knownParent && params.targetInfo?.type === 'worker' &&
      !params.targetInfo?.extensionId && /^(blob:https?:\/\/|data:)/i.test(childTargetUrl);
    if (['shared_worker','service_worker'].includes(params.targetInfo?.type) || (!/^https?:/i.test(childTargetUrl) && !newbornFrame && !inheritedWorker)) {
      (async () => {
        try {
          await debuggerSendCommand({ tabId, sessionId: params.sessionId }, 'Runtime.runIfWaitingForDebugger', {});
        } catch (resumeError) {}
        try {
          await debuggerSendCommand(source, 'Target.detachFromTarget', { sessionId: params.sessionId });
        } catch (detachError) {}
      })();
      return;
    }

    // Register before the first await so a native detach can cancel this setup.
    const currentChild = ChildSessions.register(tabId,params.sessionId,params.targetInfo?.type);
    (async () => {
      const childSession = { tabId, sessionId: params.sessionId };
      const tab = await chrome.tabs.get(tabId);
      const targetUrl = tab.pendingUrl || tab.url;
      const {active:inScope,profile} = await EnvironmentStore.forUrl(targetUrl);
      if (!currentChild()) return;
      if (!inScope) {
        ChildSessions.release(tabId,params.sessionId);
        try { await debuggerSendCommand(childSession, 'Runtime.runIfWaitingForDebugger', {}); }
        finally { await debuggerSendCommand(source, 'Target.detachFromTarget', {sessionId:params.sessionId}); }
        return;
      }

      // Capture the revision in the same storage snapshot as these profile values.

      const identity = await readNativeIdentity(tabId, { tabId });
      if (!currentChild()) return;
      const failures = await configureDebuggerSession(childSession, profile, identity, {fresh:true,resume:true,targetType:params.targetInfo?.type,isCurrent:currentChild});
      if (failures.length) {
        // Do not hold the mutation queue while an initial child read is pending.
        const failedConfiguration = await readConfiguration();
        if (!currentChild() || failedConfiguration.revision !== profile.revision) return;
        await queueConfiguration(async () => {
          if (!currentChild()) return;
          const c = await readConfiguration();
          if (!currentChild() || c.revision !== profile.revision) return;
          setDebuggerState(tabId, 'error', `child ${params.sessionId}: ${failures.join(' | ')}`);
          if (c.pendingApplication?.reason !== 'EXTENSION_TRANSITION_FAILED') {
            await chrome.storage.local.set({pendingApplication:{revision:c.revision,state:'error',reason:browserTrustRestriction({failures}).only?'BROWSER_TRUST_RESTRICTED':'RUNTIME_APPLY_FAILED'}});
          }
        });
        console.warn(
          `Child environment setup warnings for tab ${tabId} (${params.targetInfo && params.targetInfo.type}):`,
          failures.join(' | ')
        );
      }
    })().catch(async (error) => {
      if (error.staleAttachment || !currentChild()) return;
      console.warn(`Child debugger setup failed for tab ${tabId}:`, error.message);
      try {
        await debuggerSendCommand({ tabId, sessionId: params.sessionId }, 'Runtime.runIfWaitingForDebugger', {});
      } catch (resumeError) {}
    });
    return;
  }

  if (method === 'Target.detachedFromTarget' && params && params.sessionId) {
    ChildSessions.release(tabId,params.sessionId);
  }
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source && source.targetId && directlyAttachedWorkerTargets.has(source.targetId)) {
    const owner = directWorkerOwners.get(source.targetId);
    if (owner) cancelDirectWorkerTask(owner);
    directlyAttachedWorkerTargets.delete(source.targetId);
    directWorkerOwners.delete(source.targetId);
    forgetNativeOverrides({targetId:source.targetId});
    if (owner) notifyWorkerCleanup(owner.tabId);
    return;
  }

  const tabId = source && source.tabId;
  if (!Number.isInteger(tabId)) return;

  clearDebuggerTabState(tabId);
  reloadPendingTabs.delete(tabId);
  if (reason === 'canceled_by_user') {
    setTabBlocked(tabId, true).catch(() => {});
    setDebuggerState(tabId, 'blocked', '调试会话已被用户或 DevTools 断开');
  } else if (reason === 'target_closed') {
    // 导航进程置换（如新标签页 → google.com）：旧渲染目标销毁，会话陪葬。
    // 标签页还活着且可附加时自动重挂，不要躺平等手动操作。
    const detached = setDebuggerState(tabId, 'detached', '页面连接已断开，正在确认标签页是否仍然打开。');
    (async () => {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (!tab) return;
        if (!(await getExtensionEnabled())) return;
        const url = tab.pendingUrl || tab.url;
        if (!isAttachableUrl(url)) return;
        await reconcileTabEnvironment(tabId, url, { skipHeaderSync: true });
      } catch (reattachError) {
        // onDetach may follow onRemoved. Do not resurrect a closed tab or erase a new owner.
        if (/no tab|not found|closed/i.test(reattachError.message) && debuggerStateByTab.get(tabId) === detached) {
          debuggerStateByTab.delete(tabId);
        }
      }
    })();
  } else {
    setDebuggerState(tabId, 'detached', `统一环境已断开: ${reason || 'unknown'}`);
  }
});
