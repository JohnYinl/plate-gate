import { panelState } from './panel-state.js';
import { $, chooseOptions, dirty, list, markDirty, mutate, notice, numberInput, on, sectionEdits, text, value } from '../sidepanel.js';
import { renderSectionStates } from './drafts.js';

export { mountPresets, previewPlan, readRegionPreset, restorePresetEditor };

function restorePresetEditor(){const p=panelState.uiState.config.locationPresets.find(p=>p.name===panelState.loadedPresetName);if(!p)panelState.loadedPresetName='';value('preset-editor',panelState.loadedPresetName);for(const [id,k]of [['preset-name','name'],['preset-lat','latitude'],['preset-lng','longitude'],['preset-timezone','timezone']])value(id,p?.[k]);restorePlan(p);}

function showPlanFields(){
 for(const field of ['lat','lng'])$('preset-'+field+'-field').hidden=$('preset-location-mode').value!=='fixed';
 $('preset-zone-field').hidden=$('preset-zone-mode').value!=='fixed';
 $('preset-language-fields').hidden=$('preset-language-mode').value!=='custom';
}
function restorePlan(p){
 const l=p?.plan?.language;
 value('preset-location-mode',p?.plan?.location||'fixed');
 value('preset-zone-mode',p?.plan?.timezone||'fixed');
 value('preset-language-mode',l?(l.enabled?'custom':'system'):'keep');
 value('preset-languages',l?.languages.join(', ')||'');
 value('preset-header',l?.acceptLanguage||'');
 showPlanFields();
}
function readRegionPreset(draft=false){
 const location=$('preset-location-mode').value||'fixed',timezone=$('preset-zone-mode').value||'fixed';
 const mode=$('preset-language-mode').value||'keep';
 const coordinate=id=>location!=='fixed'?null:draft?$(id).value:numberInput(id);
 const p={name:$('preset-name').value.trim(),latitude:coordinate('preset-lat'),longitude:coordinate('preset-lng'),timezone:timezone==='fixed'?$('preset-timezone').value.trim():''};
 if(location==='fixed'&&timezone==='fixed'&&mode==='keep')return p;
 let language=null;
 if(mode==='custom'){
  const languages=list($('preset-languages').value);
  language={enabled:true,language:languages[0]||'',languages,acceptLanguage:$('preset-header').value.trim()};
 }else if(mode==='system')language={enabled:false,language:'en-US',languages:['en-US'],acceptLanguage:'en-US'};
 p.plan={location,timezone,language};
 return p;
}
function previewPlan(){
 const p=panelState.uiState.config.locationPresets.find(item=>item.name===$('preset-quick').value);
 if(!p){text('plan-preview',panelState.uiState.config.locationPresets.length?'选择后可预览改动。':'到「地域」创建第一个预设。');return;}
 const l=p.plan?.language;
 const loc=({auto:'跟随 IP',keep:'不变'})[p.plan?.location]||p.latitude+', '+p.longitude;
 const zone=({auto:'自动',keep:'不变'})[p.plan?.timezone]||p.timezone;
 text('plan-preview','位置 '+loc+' · 时区 '+zone+' · 语言 '+(l?(l.enabled?l.language+' · 请求头 '+l.acceptLanguage:'恢复默认'):'不变'));
}

function mountPresets() {
  on('apply-preset','click',async()=>{const name=$('preset-quick').value;if(!name)throw Error('请选择预设');await mutate('presetApply',{name,applyOpenTabs:false});notice('预设已写入设置。已打开的网页不会自动刷新，可刷新后检测。');});
  on('preset-editor','change',()=>{if(dirty.has('presets')&&!confirm('丢弃预设编辑草稿？')){value('preset-editor',panelState.loadedPresetName);return;}panelState.presetIdentityGeneration++;sectionEdits.presets=(sectionEdits.presets||0)+1;panelState.loadedPresetName=$('preset-editor').value;dirty.delete('presets');restorePresetEditor();renderSectionStates();});
  on('preset-from-manual','click',()=>{value('preset-location-mode','fixed');value('preset-zone-mode','fixed');showPlanFields();value('preset-lat',$('manual-lat').value);value('preset-lng',$('manual-lng').value);value('preset-timezone',$('timezone').value);markDirty('presets');});
  on('preset-save','click',async()=>{const preset=readRegionPreset();const originalName=panelState.loadedPresetName||undefined,identity=panelState.presetIdentityGeneration,editVersion=sectionEdits.presets||0;await mutate('presetSave',{preset,...(originalName?{originalName}:{})},'presets');if(identity===panelState.presetIdentityGeneration){panelState.loadedPresetName=preset.name;chooseOptions('preset-editor',panelState.uiState.config.locationPresets.map(p=>[p.name,p.name]),'新建预设');value('preset-editor',preset.name);if(editVersion===(sectionEdits.presets||0))restorePresetEditor();}renderSectionStates();notice('预设已保存，尚未应用。');});
  on('preset-delete','click',async()=>{
   const name=$('preset-editor').value;if(!name)throw Error('请先选中预设');if(!confirm('删除预设「'+name+'」？当前已应用的位置不会改变。'))return;
   const editVersion=sectionEdits.presets||0;
   await mutate('presetDelete',{name,confirmed:true},'presets');
   // The inputs stay editable during deletion. Only clear the editor we deleted,
   // never a newer draft or a different preset selected while awaiting the reply.
   if(panelState.loadedPresetName===name){panelState.loadedPresetName='';value('preset-editor','');}
   if((sectionEdits.presets||0)===editVersion)restorePresetEditor();
   renderSectionStates();notice(dirty.has('presets')?'预设已删除；新的尚未保存已保留。':'预设已删除');
  });
  for(const id of ['preset-location-mode','preset-zone-mode','preset-language-mode'])on(id,'change',showPlanFields);
  on('preset-quick','change',previewPlan);
  on('preset-copy-language','click',()=>{
   value('preset-languages',$('languages').value);value('preset-header',$('accept-language').value);markDirty('presets');
  });
}
