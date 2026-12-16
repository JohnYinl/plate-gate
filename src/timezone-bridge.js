// ISOLATED 世界：只读配置桥，不接受网页发来的特权操作。
(()=>{
 const settings='__ipgeo_timezone_settings_v1',ack='__ipgeo_timezone_ack_v1';
 let latest=null,closed=false,flight=false,again=false,lastRevision=-1;
 let acknowledged=-1;
 // Explicit allowlist. Future private fields added to background replies
 // must never silently travel across the isolated-world boundary.
 function pageSettings(p){
  return {
   revision:p.revision, sequence:p.sequence, enabled:p.enabled===true,
   timezone:p.enabled?p.timezone:'',
   nativeEnhancement:p.nativeEnhancement===true,
   nativeApplied:p.nativeApplied===true, nativeSettled:p.nativeSettled===true
  };
 }
 function emit(){
  if(latest&&!closed)window.dispatchEvent(new CustomEvent(settings,{detail:JSON.stringify(pageSettings(latest))}));
 }
 async function refresh(){
  if(closed)return;if(flight){again=true;return;}flight=true;
  try{const r=await chrome.runtime.sendMessage({action:'ipgeoTimezoneRead'});if(!closed&&r?.ok&&Number.isSafeInteger(r.payload?.sequence)&&r.payload.revision>=lastRevision){lastRevision=r.payload.revision;latest=r.payload;emit();}}catch{}
  finally{flight=false;if(again){again=false;void refresh();}}
 }
 // MAIN 与 ISOLATED 的执行顺序不保证；有界重发覆盖监听器先后次序。
 // Page events are untrusted. Derive the revision and zone from extension data only.
 window.addEventListener(ack,event=>{
  if(closed||!latest||acknowledged===latest.sequence||typeof event.detail!=='string'||event.detail.length>128)return;
  let reply;try{reply=JSON.parse(event.detail);}catch{return;}
  if(reply?.sequence!==latest.sequence)return;
  const allowed=!latest.enabled?['native']:latest.nativeApplied&&latest.nativeSettled&&latest.nativeEnhancement?['js','engine']:['js'];
  if(!allowed.includes(reply.mode))return;
  const snapshot={mode:reply.mode,revision:latest.revision,timezone:latest.enabled?latest.timezone:null};
  const id=latest.sequence;
  acknowledged=id;
  void chrome.runtime.sendMessage({action:'ipgeoTimezoneObserved',snapshot}).then(result=>{
   if(!result?.ok&&acknowledged===id)acknowledged=-1;
  }).catch(()=>{if(acknowledged===id)acknowledged=-1;});
 });
 chrome.runtime.onMessage.addListener(message=>{if(message?.action==='ipgeoTimezoneChanged')void refresh();});
 chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&Object.keys(changes).some(k=>['extensionEnabled','configRevision','timezoneConfig','lastIPLocation','siteScopeConfig','excludedDomains'].includes(k)))void refresh();});
 window.addEventListener('pageshow',()=>void refresh());
 window.addEventListener('pagehide',event=>{if(!event.persisted)closed=true;});
 void refresh();for(const delay of [0,25,100,300,1000,3000])setTimeout(()=>{if(!closed&&(!latest||latest.sequence!==acknowledged)){if(latest)emit();if(!latest||latest.sequence!==acknowledged)void refresh();}},delay);
})();
