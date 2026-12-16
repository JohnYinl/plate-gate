import { $, markDirty, notice, text, value } from '../sidepanel.js';
import { panelState } from './panel-state.js';

export { mountMapPanel, renderMapComparison, restoreMapStyle, syncMapFrame, updateLocation };

let latestMapLocation=null;
const mapStyleChoices=['bright','liberty','3d'];
let mapStyleRestored=false;

function renderMapStyle(){renderMapComparison();for(const style of mapStyleChoices)$('map-style-'+style)?.setAttribute('aria-pressed',String(style===panelState.mapStylePreference));}
function saveMapStyle(){
 const style=panelState.mapStylePreference,generation=panelState.mapStyleGeneration;
 panelState.mapStyleUnsaved=true;panelState.mapSaveState='saving';renderMapComparison();
 text('map-style-status','正在记住地图风格…');$('map-style-save-retry').hidden=true;
 panelState.mapStyleWrite=panelState.mapStyleWrite.catch(()=>{}).then(()=>chrome.storage.local.set({mapStylePreference:style})).then(()=>{
  if(generation===panelState.mapStyleGeneration){panelState.mapStyleUnsaved=false;panelState.mapStoredPreference=style;panelState.mapSaveState='saved';renderMapComparison();text('map-style-status','已记住地图风格（仅界面偏好）');}
 }).catch(()=>{if(generation===panelState.mapStyleGeneration){panelState.mapSaveState='error';renderMapComparison();text('map-style-status','风格已切换，但偏好保存失败。');$('map-style-save-retry').hidden=false;}});
 return panelState.mapStyleWrite;
}

async function restoreMapStyle(){
 const generation=panelState.mapStyleGeneration;
 try{const saved=await chrome.storage.local.get('mapStylePreference');if(generation===panelState.mapStyleGeneration){panelState.mapStoredPreference=mapStyleChoices.includes(saved.mapStylePreference)?saved.mapStylePreference:null;panelState.mapReadState=panelState.mapStoredPreference?'saved':saved.mapStylePreference===undefined?'missing':'invalid';panelState.mapStylePreference=panelState.mapStoredPreference||'liberty';}}
 catch{if(generation===panelState.mapStyleGeneration){panelState.mapReadState='error';}if(generation===panelState.mapStyleGeneration)text('map-style-status',`无法读取风格偏好，暂用 ${{bright:'Bright',liberty:'Liberty','3d':'3D'}[panelState.mapStylePreference]}。`);}
 mapStyleRestored=true;renderMapStyle();syncMapFrame();
}
function syncMapFrame(){
 const frame=$('map-frame');if(!frame?.contentWindow)return;
 if(!frame.getAttribute('src')){
  if(!$('view-1')?.hidden&&mapStyleRestored&&$('fold-map')?.open)frame.setAttribute('src','map.html');
  return;
 }
 if(latestMapLocation)frame.contentWindow.postMessage({location:latestMapLocation},'*');
 frame.contentWindow.postMessage({type:'mapStyle',style:panelState.mapStylePreference},'*');
 frame.contentWindow.postMessage({type:'mapVisibility',visible:!$('view-1')?.hidden&&mapStyleRestored&&$('fold-map')?.open===true},'*');
}

function updateLocation(s){
 const c=s.config,m=c.manualLocationConfig,ip=s.lastIPLocation||null,l=m.enabled?{...ip,...m}:ip;
 text('location-summary',l?`${m.enabled?'手动位置':l.country||'IP位置'} · ${l.latitude??'—'}, ${l.longitude??'—'} · ${c.timezoneConfig.mode==='manual'?c.timezoneConfig.timezone:l.timezone||'时区未知'}`:'尚无有效位置');
 const g=s.geoStatus||{};
 text('refresh-geo',m.enabled&&c.timezoneConfig.mode==='manual'?'校验手动位置（本地）':'立即检查出口 IP');
 text('geo-meta',`坐标来源：${m.enabled?'手动坐标':ip?.source||g.source||'未检查'} · 检查：${g.lastCheckedAt||'从未'} · 最近成功：${g.lastSuccessAt||'从未'}${g.error?' · 失败：'+g.error:''}${g.stale?' · 正在保留旧数据':''}${g.source==='manual'?' · 最近一次为本地手动位置校验，非出口IP查询':''}`);
 latestMapLocation=l&&Number.isFinite(l.latitude)&&Number.isFinite(l.longitude)&&Math.abs(l.latitude)<=90&&Math.abs(l.longitude)<=180?{latitude:l.latitude,longitude:l.longitude,country:typeof l.country==='string'?l.country:'手动位置'}:null;
 syncMapFrame();
}

function renderMapComparison(){
 text('map-state-compare',`侧栏当前选择：${panelState.mapStylePreference} · 本侧栏最近确认保存值：${panelState.mapStoredPreference||'无有效保存值'} · 读取：${panelState.mapReadState} · 保存状态：${panelState.mapSaveState}${panelState.snapshotMap?' · 后台快照保存值：'+(panelState.snapshotMap.storedPreference||'无有效保存值')+' / 读取：'+panelState.snapshotMap.readStatus:' · 后台快照：未手动核对'}。当前显示不等于存储证据。`);
}

function mountMapPanel() {
  for(const style of mapStyleChoices)$('map-style-'+style)?.addEventListener('click',()=>{
   const changed=style!==panelState.mapStylePreference;
   // A click is an explicit preference even when the displayed default is unchanged.
   panelState.mapStylePreference=style;panelState.mapStyleGeneration++;renderMapStyle();if(changed)syncMapFrame();saveMapStyle();
  });
  $('map-style-save-retry')?.addEventListener('click',saveMapStyle);
  $('map-frame')?.addEventListener('load',syncMapFrame);
  $('fold-map')?.addEventListener('toggle',syncMapFrame);
  window.addEventListener('message',event=>{const frame=$('map-frame'),d=event.data;if(!frame||event.source!==frame.contentWindow||!d||typeof d!=='object'||Array.isArray(d))return;if(d.type==='mapReady'){syncMapFrame();return;}if(d.type!=='mapPick'||typeof d.latitude!=='number'||typeof d.longitude!=='number'||!Number.isFinite(d.latitude)||!Number.isFinite(d.longitude)||Math.abs(d.latitude)>90||Math.abs(d.longitude)>180)return;value('manual-lat',d.latitude);value('manual-lng',d.longitude);markDirty('environment');notice('地图拾取已填入草稿；选择手动坐标并保存后才生效。');});
}
