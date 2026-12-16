import { EnvironmentStore } from './environment-store.js';
import { hostnameOf } from './environment.js';

export { fallbackSpoofTabs, injectFallbackSpoof, clearFallback, refreshFallbacks, forgetFallback, restoreFallbackTabs, disableFallbacks, acceptFrameChange, fallbackDetails };

const fallbackSpoofTabs = new Map();
const fallbackDetails = new Map();
const operations = new Map();

// Keep only tab numbers across worker suspension, never URLs or coordinates.
const sessionKey='fallbackTabIds';
let checkpoint=Promise.resolve();
function rememberTabs(){
  checkpoint=checkpoint.then(()=>chrome.storage.session.set({[sessionKey]:[...fallbackSpoofTabs.keys()]})).catch(()=>{});
  return checkpoint;
}
async function restoreFallbackTabs(){
  const ids=(await chrome.storage.session.get(sessionKey))[sessionKey];
  if(!Array.isArray(ids)||!ids.length)return;
  for(const id of ids.filter(Number.isInteger)){
    const tab=await chrome.tabs.get(id).catch(()=>null);
    if(tab&&/^https?:/.test(tab.url)&&!fallbackSpoofTabs.has(id))fallbackSpoofTabs.set(id,tab.url);
  }
  await rememberTabs();
}
async function disableFallbacks(){
  const ids=new Set([...fallbackSpoofTabs.keys(),...operations.keys()]);
  return (await Promise.all([...ids].map(clearFallback))).every(Boolean);
}

// Serialized into MAIN. Keep only reversible, document-local overrides.
// No application messages, extension API calls, or changes to Function.prototype.
function fallbackSpoofMainWorld(config) {
  const key = Symbol.for('plate-gate.fallback.cleanup');
  if (config && (location.origin !== config.origin || (self === self.top && location.href !== config.url))) return null;
  const prior = Object.getOwnPropertyDescriptor(navigator,key)?.value;
  if (typeof prior === 'function') prior();
  if (!config) return {cleared:true};

  const undo = [];
  let alive = true;
  const report = {location:false,language:false};
  function install(name,value) {
    const original = Object.getOwnPropertyDescriptor(navigator,name);
    const get = () => value;
    Object.defineProperty(navigator,name,{configurable:true,enumerable:true,get});
    undo.push(()=>{
      if (Object.getOwnPropertyDescriptor(navigator,name)?.get !== get) return;
      if (original) Object.defineProperty(navigator,name,original);
      else delete navigator[name];
    });
  }
  function restore(){
    alive = false;
    while (undo.length) undo.pop()();
    if (Object.getOwnPropertyDescriptor(navigator,key)?.value===restore) delete navigator[key];
  }
  Object.defineProperty(navigator,key,{value:restore,configurable:true});
  if (config.languages?.length) {
    const languages=Object.freeze([...config.languages]);
    try {
      install('language',languages[0]);
      install('languages',languages);
      report.language=navigator.language===languages[0] && navigator.languages===languages;
    } catch { while (undo.length) undo.pop()(); }
  }
  if (Number.isFinite(config.latitude) && Number.isFinite(config.longitude)) {
    let sequence=0;
    const watches=new Set();
    const position=()=>({timestamp:Date.now(),coords:{
      latitude:config.latitude,longitude:config.longitude,accuracy:config.accuracy,
      altitude:null,altitudeAccuracy:null,heading:null,speed:null
    }});
    const deliver=(ok,id)=>{
      if (typeof ok!=='function') throw new globalThis.TypeError('Expected a position callback');
      setTimeout(()=>{if(alive && (!id || watches.delete(id)))ok(position());},0);
    };
    const geo={
      getCurrentPosition(ok){deliver(ok);},
      watchPosition(ok){const id=++sequence;deliver(ok,id);watches.add(id);return id;},
      clearWatch(id){watches.delete(id);}
    };
    try {
      install('geolocation',geo);
      report.location=navigator.geolocation===geo;
    } catch { /* A non-configurable property must not break the language fallback. */ }
  }
  return report;
}

// Only the top isolated world watches for frame changes. No inspection of frame URLs.
function observeFallbackFrames(active) {
  const {document,MutationObserver}=globalThis;
  const key=Symbol.for('plate-gate.frame-monitor');
  if (!active) { globalThis[key]?.(); return; }
  if (globalThis[key]) return;
  let timer, next=0;
  const notify=()=>{
    if(timer)return;
    timer=setTimeout(()=>{
      timer=null;next=Date.now()+1700;
      chrome.runtime.sendMessage({action:'fallbackFrameChange'}).catch(()=>{});
    },Math.max(350,next-Date.now()));
  };
  const loaded=e=>{if(e.target?.localName==='iframe')notify();};
  const observer=new MutationObserver(records=>{
    for(const record of records)for(const node of record.removedNodes){
      if(node.localName==='iframe'||node.querySelector?.('iframe'))return notify();
    }
  });
  observer.observe(document,{subtree:true,childList:true});
  document.addEventListener('load',loaded,true);
  globalThis[key]=()=>{
    observer.disconnect();
    document.removeEventListener('load',loaded,true);
    clearTimeout(timer);
    delete globalThis[key];
  };
}

function forgetFallback(id) {
  if(fallbackSpoofTabs.delete(id))void rememberTabs();
  fallbackDetails.delete(id);
  operations.delete(id);
}
function acceptFrameChange(sender) {
  const id=sender.tab?.id, state=fallbackDetails.get(id);
  if(!state || sender.id!==chrome.runtime.id || sender.frameId!==0 ||
     sender.documentId!==state.documentId || !state.documentId ||
     sender.url!==fallbackSpoofTabs.get(id) || sender.tab.pendingUrl ||
     state.remaining<=0 || Date.now()<state.next) return false;
  state.remaining--;
  state.next=Date.now()+1500;
  return true;
}
function enqueue(id,task){
  const prior=operations.get(id);
  const job=Promise.resolve(prior).catch(()=>{}).then(()=>task(()=>operations.get(id)===job));
  operations.set(id,job);
  return job.finally(()=>{if(operations.get(id)===job)operations.delete(id);});
}
async function removeOverrides(tabId) {
  const results=await Promise.allSettled([
    chrome.scripting.executeScript({target:{tabId,allFrames:true},world:'MAIN',func:fallbackSpoofMainWorld,args:[null]}),
    chrome.scripting.executeScript({target:{tabId},world:'ISOLATED',func:observeFallbackFrames,args:[false]})
  ]);
  return results.every(r=>r.status==='fulfilled') && !!results[0].value?.some(r=>r.frameId===0&&r.result?.cleared);
}
function clearFallback(id){
  if(!fallbackSpoofTabs.has(id)&&!operations.has(id))return Promise.resolve(true);
  return enqueue(id,async current=>{
    const removed=await removeOverrides(id);
    if(current()&&removed){forgetFallback(id);await checkpoint;}
    return removed;
  });
}
function injectFallbackSpoof(tabId,url) {
  return enqueue(tabId,async current=>{
    try {
      const {active,profile,applicability}=await EnvironmentStore.forUrl(url);
      if(!current())return false;
      if(!active||hostnameOf(url)==='challenges.cloudflare.com'){
        if(fallbackSpoofTabs.has(tabId)&&await removeOverrides(tabId)&&current())forgetFallback(tabId);
        return false;
      }
      const config={url,origin:new URL(url).origin,latitude:profile.location?.latitude??null,
        longitude:profile.location?.longitude??null,accuracy:profile.location?.accuracy,languages:applicability.language?profile.languages:null};
      // Pin recipients to committed documents. A disappearing child is optional.
      const frames=await chrome.webNavigation.getAllFrames({tabId});
      const top=frames?.find(f=>f.frameId===0);
      if(!top?.documentId || top.url!==url || !current())return false;
      const apply=(documentIds,args)=>chrome.scripting.executeScript({
        target:{tabId,documentIds},world:'MAIN',func:fallbackSpoofMainWorld,args:[args]
      });
      const rows=await apply([top.documentId],config);
      const children=frames.filter(f=>f.frameId!==0 && f.documentId &&
        /^https?:/.test(f.url) && new URL(f.url).origin===config.origin);
      if(current() && rows[0]?.result && children.length)
        await apply(children.map(f=>f.documentId),{...config,url:null}).catch(()=>{});
      const main=rows?.find(r=>r.frameId===0);
      if(!main?.result||!current())return false;
      const old=fallbackDetails.get(tabId);
      const budget=old && old.documentId===main.documentId?old:{remaining:4,next:0};
      fallbackSpoofTabs.set(tabId,url);
      await rememberTabs();
      if(!current())return false;
      fallbackDetails.set(tabId,{...budget,documentId:main.documentId,
        location:applicability.location?main.result.location===true:null,
        language:applicability.language?main.result.language===true:null});
      await chrome.scripting.executeScript({target:{tabId},world:'ISOLATED',func:observeFallbackFrames,args:[true]}).catch(()=>{});
      return current();
    } catch {return false;}
  });
}
async function refreshFallbacks(){
  await Promise.all([...fallbackSpoofTabs].map(async ([id,url])=>{
    const tab=await chrome.tabs.get(id).catch(()=>null);
    if(!tab)return forgetFallback(id);
    if(tab.url===url&&!tab.pendingUrl)await injectFallbackSpoof(id,url);
  }));
}
