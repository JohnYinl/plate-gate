import { $, dirty, list, markDirty, notice, on, render, text, value } from '../sidepanel.js';
import { panelState } from './panel-state.js';
import { sectionErrors } from './drafts.js';

export { mountDomainList, renderDomainLists, toggleCurrentExclusion };

// Domain editors share the transaction revision, never each other's unsaved fields.
const domainFields={scope:'scope-domains',exclusions:'excluded-domains'};
function renderDomainLists(){
 for(const [section,id]of Object.entries({scope:'scope-domains',exclusions:'excluded-domains'})){
  const container=$(section+'-list');if(!container)continue;container.replaceChildren();
  for(const domain of list($(id).value)){
   const item=document.createElement('li'),label=document.createElement('span'),remove=document.createElement('button');label.textContent=domain;remove.textContent='移除';remove.setAttribute('aria-label','移除 '+domain+'（含子域）');
   remove.addEventListener('click',()=>{value(id,list($(id).value).filter(d=>d!==domain).join('\n'));markDirty(section);});item.append(label,remove);container.append(item);
  }
  text('state-'+section,dirty.has(section)?'尚未保存':'已保存'+(panelState.uiState?.pendingApplication?' · 待页面应用':''));
 }
}
function currentHostname(){if(!panelState.target||!panelState.targetAllowed)throw Error('受限或非 http(s) 页面，不能添加当前站点');return new URL(panelState.target.url).hostname.toLowerCase();}
function addDomain(section,domain){
 domain=domain.trim();if(!domain||domain!==domain.toLowerCase()||domain.length>253||!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(domain)||domain.split('.').some(p=>!p||p.length>63||p.startsWith('-')||p.endsWith('-')))throw Error('请输入小写纯主机名，无协议、路径或通配符');
 const id=domainFields[section],domains=list($(id).value);if(domains.includes(domain))throw Error('重复域名：'+domain);value(id,[...domains,domain].join('\n'));markDirty(section);notice('已加入本区草稿：'+domain+'（含子域）；请独立保存。');
}
function toggleCurrentExclusion(){
 const host=currentHostname(),domains=list($('excluded-domains').value),parents=domains.filter(d=>d!==host&&host.endsWith('.'+d));
 if(parents.length){$('fold-exclusions').open=true;notice('当前站点由父域规则 '+parents.join('、')+' 排除。不会自动删除父域；请在名单中明确移除对应父域规则（影响所有子域）后保存。',true);return;}
 if(domains.includes(host)){value('excluded-domains',domains.filter(d=>d!==host).join('\n'));markDirty('exclusions');notice('已从排除草稿移除 '+host+'；请保存排除名单。');}
 else addDomain('exclusions',host);
}

function mountDomainList() {
  for(const section of ['scope','exclusions']){
   on(section+'-add','click',()=>{addDomain(section,$(section+'-new').value);value(section+'-new','');});
   on(section+'-add-current','click',()=>section==='scope'?addDomain(section,currentHostname()):toggleCurrentExclusion());
   on('undo-'+section,'click',()=>{dirty.delete(section);delete sectionErrors[section];render(panelState.uiState);notice('已撤销本区修改，其他草稿保留。');});
  }
}
