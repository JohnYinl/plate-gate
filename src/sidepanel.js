import { panelState } from './ui/panel-state.js';
import { hasEnvironmentDraft, invalidateObservation, paint, pendingMessage, renderConfigured } from './ui/observations.js';
import { restoreMapStyle, updateLocation } from './ui/map-panel.js';
import { renderDomainLists, toggleCurrentExclusion } from './ui/domain-list.js';
import { actionSection, assertSectionBaseline, pendingSections, readConflicts, renderConflicts, renderSectionStates, sectionErrors } from './ui/drafts.js';
import { previewPlan, restorePresetEditor } from './ui/presets.js';
import { RegionStatus } from './ui/status.js';
import { RegionStatusText } from './ui/status-text.js';
import { ConfigurationDiff } from './configuration-diff.js';
import { refreshWebRtc, invalidateApplicationTarget, readApplicationReport } from './ui/reports.js';

export { readPrecision, $, checked, chooseOptions, dirty, invalidatePreview, list, markDirty, message, mountSidepanel, mutate, notice, numberInput, on, render, sectionBaselines, sectionEdits, sections, text, transitionFailed, value };

// The single sidebar uses the background configuration API. The DOM is presentation,
// not an independent configuration store. Draft sections are never silently replaced.
const $=id=>document.getElementById(id);
let targetEpoch=0;
let targets=[], saving=false;

function invalidatePreview(){panelState.transferGeneration++;panelState.preview=null;if($('confirm-import'))$('confirm-import').disabled=true;text('import-effect','预览无效或尚未校验，请重新预览；旧内容不可导入。');$('import-diff')?.replaceChildren();}
const dirty=new Set(),sectionEdits={},sectionBaselines={};

const sections={environment:['language-enabled','language','languages','accept-language','timezone-enabled','timezone-mode','timezone','timezone-native','manual-enabled','manual-lat','manual-lng','geo-accuracy','geo-min','geo-max','geo-position','geo-radius','geo-cadence'],scope:['scope-mode','scope-domains'],exclusions:['excluded-domains'],webrtc:['webrtc-mode'],worker:['worker-enabled'],presets:['preset-location-mode','preset-zone-mode','preset-language-mode','preset-languages','preset-header','preset-name','preset-timezone','preset-lat','preset-lng'],transfer:['import-text']};
function message(op,data={}){return new Promise((resolve,reject)=>chrome.runtime.sendMessage({action:'v2',op,...data},r=>{if(chrome.runtime.lastError)reject(Error(chrome.runtime.lastError.message));else if(!r||r.status!=='ok')reject(Object.assign(Error(r?.message||'后台无响应'),r?.saved===true?{saved:true,revision:r.revision,pendingApplication:r.pendingApplication}:{}));else resolve(r);}));}
function notice(text,error=false){$('notice').textContent=text;$('notice').className=error?'error':'';}
function text(id,value){if($(id))$(id).textContent=value;}
function value(id,v){if($(id))$(id).value=v??'';}
function checked(id,v){if($(id))$(id).checked=!!v;}
function list(v){return v.split(/[\n,]+/).map(s=>s.trim()).filter(Boolean);}
function displayPrecision(){
 const mode=$('geo-accuracy').value;
 $('geo-min-row').hidden=mode==='auto';
 $('geo-max-row').hidden=mode!=='range';
 $('geo-area').hidden=$('geo-position').value!=='approximate';
 text('geo-min-caption',mode==='range'?'下限（米）':'精度（米）');
 text('geo-accuracy-help',mode==='auto'?'桌面设备 35–100 米，移动设备 5–15 米。同一地区保持稳定。':mode==='range'?'在上下限内为当前地区选定一个稳定值。':'可填 1–10000 米的整数，默认 50 米。');
}
function readPrecision(){
 const accuracy=$('geo-accuracy').value,position=$('geo-position').value;
 const min=accuracy==='auto'?50:Number($('geo-min').value);
 if(position==='site'&&accuracy==='fixed'&&min===50)return {};
 return {precision:{accuracy,min,max:accuracy==='range'?Number($('geo-max').value):min,position,
   radius:position==='approximate'?Number($('geo-radius').value):500,
   cadence:position==='approximate'?$('geo-cadence').value:'never'}};
}
function numberInput(id){const v=$(id).value.trim();if(!v)throw Error('坐标或端口不能为空');const n=Number(v);if(!Number.isFinite(n))throw Error('请输入完整数值');return n;}
function chooseOptions(id,entries,placeholder){const el=$(id);if(!el)return;const selected=el.value;el.replaceChildren();const first=document.createElement('option');first.value='';first.textContent=placeholder;el.append(first);for(const [v,label]of entries){const o=document.createElement('option');o.value=String(v);o.textContent=label;el.append(o);}el.value=entries.some(([v])=>String(v)===selected)?selected:'';}
function transitionFailed(s=panelState.uiState){return s?.pendingApplication?.reason==='EXTENSION_TRANSITION_FAILED';}
function pendingActionDisabled(){const firstLoad=panelState.uiState?.enabled&&panelState.targetAllowed&&panelState.runtimeState?.inScope!==false&&panelState.runtimeState?.attached&&panelState.runtimeState?.firstLoad?.state==='unconfirmed';return (!panelState.uiState?.pendingApplication&&!firstLoad)||(!panelState.uiState.enabled&&!transitionFailed());}
function render(s,force=false){
 if(panelState.uiState&&JSON.stringify([panelState.uiState.revision,panelState.uiState.enabled,panelState.uiState.lastIPLocation])!==JSON.stringify([s.revision,s.enabled,s.lastIPLocation]))invalidateObservation('配置或位置变化，检测过时');
 panelState.uiState=s;if($('fold-webrtc')?.open)refreshWebRtc();renderConfigured();checked('enabled',s.enabled);text('pending',pendingMessage(s));
 updateLocation(s);if($('pending'))$('pending').className=s.pendingApplication?.state==='error'?'state-error':'state-neutral';const c=s.config;
 if(force||!dirty.has('environment')){
  const l=c.languageConfig,t=c.timezoneConfig,m=c.manualLocationConfig;
  checked('language-enabled',l.enabled);value('language',l.language);value('languages',l.languages.join(','));value('accept-language',l.acceptLanguage);
  checked('timezone-enabled',t.enabled);checked('timezone-native',t.nativeEnhancement===true);value('timezone-mode',t.mode);value('timezone',t.timezone);checked('manual-enabled',m.enabled);value('manual-lat',m.latitude);value('manual-lng',m.longitude);
  const p=m.precision;
  value('geo-accuracy',p?.accuracy??'fixed');value('geo-min',p?.min??50);value('geo-max',p?.max??100);
  value('geo-position',p?.position??'site');value('geo-radius',p?.radius??500);value('geo-cadence',p?.cadence??'never');
  displayPrecision();
 }
 if(force||!dirty.has('scope')){value('scope-mode',c.siteScopeConfig.mode);value('scope-domains',c.siteScopeConfig.domains.join('\n'));}
 if(force||!dirty.has('exclusions'))value('excluded-domains',c.excludedDomains.join('\n'));
 if(force||!dirty.has('webrtc'))value('webrtc-mode',c.webRtcConfig.globalMode);
 if(force||!dirty.has('worker'))checked('worker-enabled',c.workerConfig.sharedWorkerEnabled);
 renderDomainLists();renderSectionStates();
 chooseOptions('preset-quick',c.locationPresets.map(p=>[p.name,p.name]),'选择地域预设');previewPlan();
 if(force||!dirty.has('presets')){chooseOptions('preset-editor',c.locationPresets.map(p=>[p.name,p.name]),'新建预设');restorePresetEditor();renderSectionStates();}
 if($('apply-pending')){$('apply-pending').disabled=pendingActionDisabled();text('apply-pending',transitionFailed(s)?'重试'+(s.enabled?'开启':'关闭')+'扩展':'应用设置并刷新所有匹配网页');}
}

async function reloadConfiguration(discard=false){
 const request=++panelState.configurationReadGeneration,edits={...sectionEdits};
 if(discard){panelState.presetIdentityGeneration++;invalidatePreview();}
 const s=await message('snapshot');if(request!==panelState.configurationReadGeneration)return;
 if(!discard&&dirty.size&&panelState.uiState&&s.revision!==panelState.uiState.revision){panelState.latestExternal=s;$('external-change').hidden=false;renderConflicts();updateLocation(s);return;}
 if(discard){
  for(const section of Object.keys(sections))if((sectionEdits[section]||0)===(edits[section]||0)){dirty.delete(section);delete sectionBaselines[section];delete sectionErrors[section];}
  if(!dirty.has('webrtc'))checked('webrtc-confirm',false);
  if(!dirty.has('worker'))checked('worker-confirm',false);
  if(!dirty.has('transfer')){invalidatePreview();value('import-text','');value('import-file','');text('import-preview','尚未预览');checked('import-webrtc',false);checked('import-worker',false);checked('import-open-tabs',false);}
 }
 render(s);panelState.latestExternal=null;renderConflicts();
}

let statusRequest=0;
async function status(){
 text('site-name',panelState.target?.url?new URL(panelState.target.url).hostname:'请打开普通网页');
 text('connection-details','');
 const request=++statusRequest;
 panelState.targetAllowed=false;
 if(!panelState.target){panelState.runtimeState=null;paint('environment-state','此页不支持');text('effect-reason','浏览器设置页和新标签页无法检测。');targetButtons('受限或非 http(s) 页面，不能添加当前站点或重挂');return;}
 const selected={...panelState.target},epoch=targetEpoch;
 try{const {state}=await message('status',{tabId:selected.id,url:selected.url});if(request!==statusRequest||epoch!==targetEpoch||panelState.target?.id!==selected.id||panelState.target?.url!==selected.url)return;
  panelState.runtimeState=state;panelState.targetAllowed=!state.privateHost;targetButtons(state.privateHost?'局域网和本机始终自动排除，不能加入当前站点':'');
  const model=RegionStatus.project(state,panelState.uiState);
  const {label,tone,reasons}=RegionStatusText.describe(model,state,hasEnvironmentDraft());
  const tz=state.timezoneRuntime;
  text('connection-details',[state.message,...(tz?.warnings||[]),tz?.limitations,panelState.uiState.pendingApplication?.reason].filter(Boolean).join('\n')||'暂无更多信息');

paint('environment-state',label,tone);text('effect-reason',reasons.join(' '));
  text('exclude',list($('excluded-domains').value).some(d=>state.host===d||state.host?.endsWith('.'+d))?'取消当前站点排除（草稿）':'排除当前站点（草稿）');
  $('repair').disabled=!model.repair;
  $('apply-pending').disabled=pendingActionDisabled();
 }catch(e){if(request!==statusRequest||epoch!==targetEpoch||panelState.target?.id!==selected.id||panelState.target?.url!==selected.url)return;paint('environment-state',e.message,'error');targetButtons(e.message);}
}
function targetButtons(reason){for(const id of ['exclude','scope-add-current','exclusions-add-current','repair','self-check','geo-check'])if($(id))$(id).disabled=!!reason;for(const name of ['scope','exclusions'])text(name+'-reason',reason||'当前主机（含子域）；添加后需本区保存。');}
async function followActiveTarget(){
 const epoch=++targetEpoch;
 const active=(await chrome.tabs.query({active:true,currentWindow:true}))[0];
 const tabs=(await message('targets')).tabs;
 if(epoch!==targetEpoch)return;
 const next=tabs.find(t=>t.id===active?.id&&t.url===active?.url)||null;
 if(next?.id!==panelState.target?.id||next?.url!==panelState.target?.url)invalidateObservation('当前网页尚未检测');
 targets=next?[next]:[];panelState.target=next;chooseOptions('target',targets.map(t=>[t.id,t.title+' · '+t.url]),'当前标签不可操作');value('target',panelState.target?.id||'');
 text('target-url',active?.url||'无活动标签');await status();
}
async function loadTargets(){return followActiveTarget();}

async function recoverSavedFailure(error){
 if(error.saved!==true||!Number.isInteger(error.revision))return;
 // Never pair an acknowledged revision with an older full config.
 const s=await message('snapshot');
 if(s.revision===error.revision)render(s);
 else {$('external-change').hidden=false;panelState.uiState.pendingApplication=error.pendingApplication;render(panelState.uiState);}
 invalidatePreview();if($('confirm-import'))$('confirm-import').disabled=true;
}
let mutationQueue=null;
function mutate(op,data={},section=null){
 const editVersion=sectionEdits[section]||0;
 const run=()=>performMutation(op,data,section,editVersion);
 const result=mutationQueue?mutationQueue.then(run):run();
 const tail=result.catch(()=>{});mutationQueue=tail;
 void tail.then(()=>{if(mutationQueue===tail)mutationQueue=null;});return result;
}
async function performMutation(op,data,section,editVersion){
 if(!panelState.uiState)throw Error('配置尚未加载');
 saving=true;let reportReady=false;
 try{assertSectionBaseline(section);const r=await message(op,{revision:panelState.uiState.revision,...(typeof data==='function'?data():data)});reportReady=true;if(Number.isInteger(r.revision)&&r.config)panelState.uiState={...panelState.uiState,...r};if(section){if((sectionEdits[section]||0)===editVersion){dirty.delete(section);delete sectionBaselines[section];}else if(r.config){sectionBaselines[section]={revision:r.revision,config:ConfigurationDiff.clone(r.config)};}delete sectionErrors[section];}invalidatePreview();if($('confirm-import'))$('confirm-import').disabled=true;await reloadConfiguration();await status();return r;}
 catch(error){reportReady=error.saved===true||op==='retryApplication';if(!error.saved&&/配置冲突/.test(error.message)){if(section)value('conflict-section',section);await readConflicts().catch(()=>{$('external-change').hidden=false;});}await recoverSavedFailure(error);if(error.saved===true&&section&&panelState.uiState.revision===error.revision)sectionBaselines[section]={revision:panelState.uiState.revision,config:ConfigurationDiff.clone(panelState.uiState.config)};if(section){sectionErrors[section]=error.message;renderSectionStates();}throw error;}
  finally{saving=false;if(reportReady)await readApplicationReport().catch(e=>text('application-meta','读取逐页结果失败：'+e.message));}
 }
async function saveSection(section,applyOpenTabs=false){
 if(applyOpenTabs&&!confirm("保存全局环境配置，并安全刷新所有窗口中符合范围的已开页面？加载中会延后。请先保存网页表单。"))return;
 const c=JSON.parse(JSON.stringify(panelState.uiState.config));
 if(section==='environment'){
  c.languageConfig={enabled:$('language-enabled').checked,language:$('language').value.trim(),languages:list($('languages').value),acceptLanguage:$('accept-language').value.trim()};
  c.timezoneConfig={enabled:$('timezone-enabled').checked,mode:$('timezone-mode').value,timezone:$('timezone').value.trim(),nativeEnhancement:$('timezone-native').checked};
  const hasCoords=$('manual-lat').value.trim()!==''||$('manual-lng').value.trim()!=='';
  c.manualLocationConfig={enabled:$('manual-enabled').checked,latitude:hasCoords||$('manual-enabled').checked?numberInput('manual-lat'):null,longitude:hasCoords||$('manual-enabled').checked?numberInput('manual-lng'):null,...readPrecision()};
 }else if(section==='scope'){
  c.siteScopeConfig={...c.siteScopeConfig,mode:$('scope-mode').value,domains:list($('scope-domains').value)};
 }else if(section==='exclusions'){
  c.excludedDomains=list($('excluded-domains').value);c.siteScopeConfig.excludedDomains=c.excludedDomains;
 }else if(section==='worker'){
  if($('worker-enabled').checked&&!$('worker-confirm').checked)throw Error('请独立确认 Worker 高级开启风险');
  c.workerConfig={sharedWorkerEnabled:$('worker-enabled').checked};
 }else if(section==='webrtc'){
  if(!$('webrtc-confirm').checked)throw Error('请先确认浏览器全局 WebRTC 影响');
  c.webRtcConfig={globalMode:$('webrtc-mode').value};
 }
 // Capture this click's draft, but build the full payload only after prior writes settle.
 await mutate('commit',()=>{
  const config=JSON.parse(JSON.stringify(panelState.uiState.config));
  if(section==='environment')for(const k of ['languageConfig','timezoneConfig','manualLocationConfig'])config[k]=c[k];
  else if(section==='scope')config.siteScopeConfig={...config.siteScopeConfig,mode:c.siteScopeConfig.mode,domains:c.siteScopeConfig.domains};
  else if(section==='exclusions'){config.excludedDomains=c.excludedDomains;config.siteScopeConfig.excludedDomains=c.excludedDomains;}
  else if(section==='webrtc')config.webRtcConfig=c.webRtcConfig;
  else if(section==='worker')config.workerConfig=c.workerConfig;
  return {config,retryWebRtc:section==='webrtc',webRtcConfirmed:section==='webrtc',workerConfirmed:section==='worker',applyOpenTabs};
 },section);checked('webrtc-confirm',false);checked('worker-confirm',false);
 let result=!panelState.uiState.enabled?'已保存，未应用：扩展未启用。':applyOpenTabs?'已保存。正在刷新匹配的网页，加载完成后可到「当前」检测。':'已保存。已打开的网页不会自动刷新，需要时请到「当前」应用设置。';
 if(!c.timezoneConfig.enabled||c.timezoneConfig.mode==='auto')result+=' 时区当前为'+(!c.timezoneConfig.enabled?'原生（伪装关闭）':'自动 IP，固定时区不生效')+'。';
 if(!c.manualLocationConfig.enabled)result+=' 手动坐标未启用，跟随 IP。';
 if(!panelState.target)result+=' 当前标签为受限或非 http(s) 页面，未应用到当前页。';
 else {const r=await message('status',{tabId:panelState.target.id,url:panelState.target.url}).catch(()=>null);if(r?.state?.mode==='none'||r?.state?.status==='excluded')result+=' 当前页状态：'+r.state.status+' '+(r.state.message||'');}
 notice(section==='worker'?'后台脚本设置已保存；'+(panelState.uiState.workerApplication?.reason||'未确认运行态')+'。不刷新网页。':section==='webrtc'?'WebRTC 已保存；'+(panelState.uiState.webRtcApplication?.reason||'未检测浏览器实际控制权')+'。不刷新网页。':result);
}
function on(id,event,fn){
 const el=$(id);if(!el)return;
 // Never disable editable controls: even a microtask-long toggle can end focus/IME.
 const buttonClick=event==='click'&&el.tagName==='BUTTON';let running=false;
 el.addEventListener(event,async e=>{
  if(buttonClick&&(running||el.disabled))return;
  const editSection=actionSection(id);if(editSection&&buttonClick){pendingSections.add(editSection);delete sectionErrors[editSection];renderSectionStates();}
  const was=el.disabled;if(buttonClick){running=true;el.disabled=true;}
  try{await fn(e);}catch(err){if(editSection){sectionErrors[editSection]=err.message;}notice(err.message,true);}
  finally{if(editSection){pendingSections.delete(editSection);renderSectionStates();}if(buttonClick){running=false;el.disabled=id==='confirm-import'?!panelState.preview:id==='apply-pending'?pendingActionDisabled():was;}}
 });
}
function markDirty(section){if(!dirty.has(section)&&panelState.uiState)sectionBaselines[section]={revision:panelState.uiState.revision,config:ConfigurationDiff.clone(panelState.uiState.config)};sectionEdits[section]=(sectionEdits[section]||0)+1;dirty.add(section);if(['environment','scope','exclusions','transfer'].includes(section))invalidateObservation('尚未保存，旧检测过时',false);delete sectionErrors[section];renderDomainLists();renderSectionStates();notice('有尚未保存');if(section==='transfer'){checked('import-webrtc',false);checked('import-worker',false);checked('import-open-tabs',false);invalidatePreview();$('confirm-import').disabled=true;}}

// Editing an explicit fixed value selects its mode visibly; users can still turn it off afterwards.

let panelExpansion={};
async function restoreExpansion(){const saved=await chrome.storage.local.get('panelExpansion');panelExpansion=saved.panelExpansion||{};for(const name of ['environment','scope','exclusions','webrtc','worker','presets','diagnostics','transfer']){const el=$('fold-'+name);if(!el)continue;if(typeof panelExpansion[el.id]==='boolean')el.open=panelExpansion[el.id];el.addEventListener('toggle',async()=>{panelExpansion[el.id]=el.open;try{await chrome.storage.local.set({panelExpansion:{...panelExpansion}});}catch(e){notice('分区状态保存失败：'+e.message,true);}});}}

function mountSidepanel() {
  chrome.runtime.onMessage.addListener(event=>{
   if(event?.action!=='environmentStateChanged'||!panelState.target||event.tabId!==panelState.target.id)return;
   invalidateObservation('附加状态变化，旧检测过时');
   void status().catch(e=>notice(e.message,true));
  });
  chrome.tabs.onActivated.addListener(()=>{invalidateObservation('目标切换，未检测');return followActiveTarget().catch(e=>notice(e.message,true));});
  chrome.tabs.onUpdated.addListener((id,change)=>{if(change.url||change.status==='loading')invalidateApplicationTarget(id);if(id===panelState.target?.id&&(change.url||change.status==='loading'))invalidateObservation('页面导航，旧检测过时');if(id===panelState.target?.id||change.url)return followActiveTarget().catch(e=>notice(e.message,true));});
  chrome.tabs.onRemoved.addListener(id=>{invalidateApplicationTarget(id);if(id===panelState.target?.id)invalidateObservation('目标已关闭，未检测');return followActiveTarget().catch(e=>notice(e.message,true));});
  for(const [section,ids]of Object.entries(sections))for(const id of ids)for(const event of ['input','change'])if($(id))$(id).addEventListener(event,()=>markDirty(section));
  for(const id of ['geo-accuracy','geo-position'])on(id,'change',displayPrecision);
  on('timezone','input',()=>{checked('timezone-enabled',true);value('timezone-mode','manual');notice('已选择固定时区；保存后生效。');});
  for(const id of ['manual-lat','manual-lng'])on(id,'input',()=>{checked('manual-enabled',true);notice('已选择手动坐标；两项填写完整并保存后生效。');});
  chrome.storage.onChanged.addListener(async(changes,area)=>{
   if(area==='session'&&changes.applicationReport&&panelState.applicationReport)await readApplicationReport().catch(e=>text('application-meta','读取逐页结果失败：'+e.message));
   if(area==='local'&&changes.mapStylePreference){
    // Wait for this panel's writes, then read the current value, not a stale event payload.
    await panelState.mapStyleWrite;
    if(!panelState.mapStyleUnsaved){panelState.mapStyleGeneration++;await restoreMapStyle();}
   }
   if(area!=='local'||!panelState.uiState)return;
   if(changes.workerApplication&&!saving){const latest=await message('snapshot');if(latest.revision===panelState.uiState.revision){panelState.uiState.workerApplication=latest.workerApplication;renderSectionStates();}}
   if(changes.configRevision||changes.lastIPLocation||changes.lastLocation||changes.extensionEnabled||Object.keys(changes).some(k=>Object.keys(panelState.uiState.config).includes(k)))invalidateObservation('配置或位置变化，旧检测过时');
   if(changes.configRevision){invalidatePreview();invalidateApplicationTarget();}
   if(saving)return;
   if(changes.configRevision||Object.keys(changes).some(k=>Object.keys(panelState.uiState.config).includes(k))){
    if(saving)return;
    invalidatePreview();if($('confirm-import'))$('confirm-import').disabled=true;
    if(dirty.size){await readConflicts();notice('外部配置已变更。草稿保留，请逐区比较并解决冲突。',true);return;}
    await reloadConfiguration();await status();
   }else if(changes.lastLocation||changes.geoStatus||changes.pendingApplication||changes.extensionEnabled){const s=await message('snapshot');if(dirty.size){updateLocation(s);checked('enabled',s.enabled);}else render(s);}
  });
  on('reload-config','click',async()=>{if(dirty.size&&!confirm('丢弃本页尚未保存并加载最新配置？'))return;await reloadConfiguration(true);notice('已重载最新配置');});
  on('enabled','change',async()=>{await mutate('enable',{enabled:$('enabled').checked});notice(panelState.uiState.enabled?'已启用':'已关闭扩展；旧页面JS需手动刷新恢复原生');});
  on('reload-targets','click',()=>loadTargets());
  on('target','change',async()=>{panelState.target=targets.find(t=>String(t.id)===$('target').value)||null;invalidateObservation('目标已变更，未检测');await status();});
  on('exclude','click',()=>toggleCurrentExclusion());
  on('repair','click',async()=>{if(!panelState.target||!confirm('重新连接并刷新目标页面？请先保存表单。'))return;try{await message('repair',{tabId:panelState.target.id,url:panelState.target.url});}finally{await readApplicationReport().catch(e=>text('application-meta','读取逐页结果失败：'+e.message));}await status();notice('已请求重新连接刷新；导航状态会受到保护。');});
  on('refresh-geo','click',async()=>{const r=await message('refreshGeo');await reloadConfiguration();notice(r.geo.ok?(panelState.uiState.geoStatus?.source==='manual'?'手动位置校验完成（未请求IP服务）':'出口位置检查完成（仅实际变化才刷新已管理页）'):'检查失败：'+(r.geo.error||'扩展未启用')+'；保留旧位置',!r.geo.ok);});
  on('auto-location','click',async()=>{await mutate('autoLocation');notice('已恢复自动 IP 配置；无已确认IP位置时不使用旧手动坐标，请点击「立即检查出口 IP」。');});
  on('save-apply-environment','click',()=>saveSection('environment',true));
  for(const s of ['environment','scope','exclusions','webrtc','worker'])on('save-'+s,'click',()=>saveSection(s));
  on('apply-pending','click',async()=>{
   if(transitionFailed()){
    const enabled=panelState.uiState.enabled;
    if(!confirm('重试已保存的'+(enabled?'开启':'关闭')+'状态？这会重试浏览器全局启停（含 WebRTC 控制），不改变已保存策略，也不提交草稿。'+(enabled?'开启可能安全刷新符合范围的页面，请先保存表单。':'关闭后旧页面JS仍需手动刷新恢复原生。')+'独立页面待应用事项将保留。'))return;
    await mutate('enable',{enabled});notice(enabled?'已重试开启；独立页面待应用事项保留，请按提示另行应用。':'已关闭扩展；旧页面JS需手动刷新恢复原生。独立页面待应用事项保留。');return;
   }
   if(confirm('将已保存配置应用到已开页面，并在导航安全时刷新？先保存表单。')){await mutate('applyPending');notice('已请求应用；加载中的页面会延后安全刷新。');}
  });
  document.addEventListener('DOMContentLoaded',async()=>{try{await restoreMapStyle();await restoreExpansion();await reloadConfiguration();await loadTargets(true);}catch(e){notice('加载失败：'+e.message,true);}});
}
