import { configureDebuggerSession, forgetNativeOverrides, overrideSessionKey, sendNativeCommand } from './native-commands.js';

export { childCounts, ChildSessions, childSessionsByTab, childTargetTypesByTab, debuggerSendCommand, syncExistingChild };

const childSessionsByTab = new Map();
const childTargetTypesByTab = new Map(); // tabId -> (sessionId -> native targetInfo.type)

// All child ownership changes go through this registry. The lease, not
// a reused tab/session string, identifies one asynchronous configuration.
const ChildSessions = (() => {
  const leases = new Map();
  function ensure(tabId) {
    if (!childSessionsByTab.has(tabId)) childSessionsByTab.set(tabId,new Set());
    return childSessionsByTab.get(tabId);
  }
  function release(tabId,sessionId) {
    leases.get(tabId)?.delete(sessionId);
    if (!leases.get(tabId)?.size) leases.delete(tabId);
    cancelChildCommands(tabId,sessionId);
    forgetNativeOverrides({tabId,sessionId});
    childSessionsByTab.get(tabId)?.delete(sessionId);
    const types=childTargetTypesByTab.get(tabId);
    types?.delete(sessionId);
    if (!types?.size) childTargetTypesByTab.delete(tabId);
  }
  function clear(tabId) {
    for (const id of childSessionsByTab.get(tabId)||[]) release(tabId,id);
    childSessionsByTab.delete(tabId);
    childTargetTypesByTab.delete(tabId);
    leases.delete(tabId);
  }
  function current(tabId,sessionId) {
    const sessions=childSessionsByTab.get(tabId);
    const lease=leases.get(tabId)?.get(sessionId);
    return ()=>sessions?.has(sessionId) && sessions===childSessionsByTab.get(tabId)
      && lease===leases.get(tabId)?.get(sessionId);
  }
  function register(tabId,id,type) {
    const sessions=ensure(tabId);
    if (sessions.has(id)) release(tabId,id);
    sessions.add(id);
    if (!leases.has(tabId)) leases.set(tabId,new Map());
    leases.get(tabId).set(id,{});
    if (!childTargetTypesByTab.has(tabId)) childTargetTypesByTab.set(tabId,new Map());
    childTargetTypesByTab.get(tabId).set(id,type);
    return current(tabId,id);
  }
  return Object.freeze({ensure,register,current,release,clear});
})();

// Chromium can detach a short-lived worker without ever calling sendCommand's
// callback. Cancel only that child's wait, never a live sibling or root command.
const childCommandWaiters = new Map();
function cancelChildCommands(tabId,sessionId) {
  const key = overrideSessionKey({tabId,sessionId});
  const pending = childCommandWaiters.get(key);
  childCommandWaiters.delete(key);
  if (pending) for (const cancel of pending) cancel();
}
function debuggerSendCommand(session, method, params = {}) {
  if (!session.sessionId || !childSessionsByTab.get(session.tabId)?.has(session.sessionId))
    return sendNativeCommand(session,method,params);
  const key = overrideSessionKey(session);
  const pending = childCommandWaiters.get(key) || new Set();
  childCommandWaiters.set(key,pending);
  let cancel;
  const detached = new Promise((_,reject)=>{
    cancel = () => reject(Object.assign(Error('子页面或后台脚本已断开'),{staleAttachment:true}));
    pending.add(cancel);
  });
  return Promise.race([sendNativeCommand(session,method,params),detached]).finally(()=>{
    pending.delete(cancel);
    if (!pending.size && childCommandWaiters.get(key)===pending) childCommandWaiters.delete(key);
  });
}

async function syncExistingChild(tabId,sessionId,profile,identity,isCurrent) {
  const live=ChildSessions.current(tabId,sessionId);
  if(!live())return [];
  try{
    const failures=await configureDebuggerSession({tabId,sessionId},profile,identity,{
      targetType:childTargetTypesByTab.get(tabId)?.get(sessionId),
      isCurrent:()=>live()&&(!isCurrent||isCurrent())
    });
    return live()?failures:[];
  }catch(error){
    if(error.staleAttachment&&!live())return [];
    throw error;
  }
}

function childCounts() {
  return {childRoots: childSessionsByTab.size, pendingCommands: childCommandWaiters.size};
}
