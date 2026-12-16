import { panelState } from './panel-state.js';
import { $, dirty, message, on, text, transitionFailed } from '../sidepanel.js';
import { RegionStatusText } from './status-text.js';
import { RegionStatus } from './status.js';

export { hasEnvironmentDraft, invalidateObservation, mountObservations, paint, pendingMessage, renderConfigured };

async function check(geolocation){
 if(!panelState.target)throw Error('请先选择待检测标签页');
 const selected={...panelState.target},epoch=++panelState.observationEpoch;resetMeasured('检测中');text('check-result',geolocation?'检测中（最多约8秒，可能请求位置授权）…':'读取页面实际值…');
 try{const {result}=await message('selfCheck',{tabId:selected.id,url:selected.url,geolocation});if(epoch!==panelState.observationEpoch||panelState.target?.id!==selected.id||panelState.target?.url!==selected.url)return;renderMeasured(result);renderCheckDetails(result);void readPolicySummary(epoch);}
 catch(e){if(epoch!==panelState.observationEpoch)return;resetMeasured('检测失败：'+e.message,'error');text('check-result','检测未完成：'+e.message);throw e;}
}

function paint(id,label,tone='neutral'){text(id,label);if($(id))$(id).className='state-'+tone;}
function hasEnvironmentDraft(){return ['environment','scope','exclusions','transfer'].some(s=>dirty.has(s));}
function resetMeasured(reason,tone='neutral'){text('health-policy','');if($('readings'))$('readings').className='environment-rows awaiting';for(const k of ['timezone','location','language'])paint('actual-'+k,reason==='检测中'?'检测中':tone==='error'?'检测失败':'未检测',tone);text('check-meta',reason==='当前网页尚未检测'?'':reason);}
function invalidateObservation(reason,attachmentChanged=true){panelState.observationEpoch++;resetMeasured(reason);text('check-result',reason);if(attachmentChanged)paint('environment-state','状态需重新确认 · '+reason);}
function pendingMessage(s){
 if(transitionFailed(s))return '开关已保存，但未能'+(s.enabled?'开启':'关闭')+'扩展。请重试，待应用的网页设置会保留。';
 const p=s.pendingApplication;
 if(!p)return '';
 if(p.reason==='BROWSER_TRUST_RESTRICTED')return '设置已保存。浏览器限制了部分原生功能，重复应用也无法解除限制。请查看连接详情。';
 if(!s.enabled)return '设置已保存，开启扩展后才能应用。';
 if(p.state==='error')return '已保存，但有网页未能应用。请查看上次应用结果，再选择需要重试的网页。';
 if(!s.config.languageConfig.enabled)return '语言已设为跟随浏览器。已打开的网页和后台脚本可能还记着旧语言，请先保存网页内容再刷新。';
 return '设置已保存。已打开的网页可能仍在使用旧值，请先保存网页内容，再应用并刷新。';
}
function renderConfigured(){
 if(!panelState.uiState)return;const c=panelState.uiState.config,t=c.timezoneConfig,m=c.manualLocationConfig,l=c.languageConfig;
 text('configured-timezone',''+(!t.enabled?'跟随浏览器':t.mode==='auto'?'跟随 IP · '+(panelState.uiState.lastIPLocation?.timezone||'尚无已确认时区'):'固定 · '+t.timezone));
 text('configured-location',''+(m.enabled?'手动 · '+m.latitude+', '+m.longitude:'跟随 IP · '+(panelState.uiState.lastIPLocation?panelState.uiState.lastIPLocation.latitude+', '+panelState.uiState.lastIPLocation.longitude:'尚无已确认坐标')));
 text('configured-language',''+(l.enabled?l.language+' ['+l.languages.join(', ')+']':'跟随浏览器'));
}
function measurementComparison(result,key){
 return RegionStatusText.comparison(RegionStatus.measurement(result,key,panelState.uiState,panelState.runtimeState));
}
function renderCheckDetails(result){
 const a=result.actual,c=result.configured,g=a.geolocation,t=result.comparison?.location?.toleranceDegrees??0.001;
 const verdict=key=>hasEnvironmentDraft()?'草稿未保存，不能证明草稿生效':measurementComparison(result,key).label;
 text('check-result',`实测时间：${result.checkedAt}\n适用范围：${result.applicability?.reason||'仅比较已启用且在范围内的能力'}\n时区 实测 ${a.timezone} / 配置 ${c.timezone||'原生'} · ${verdict('timezone')}\n时区别名按语义比较，保留原始标识；方法：${result.comparison?.timezone?.method||'旧接口未报告'}。不是凭今日 UTC offset 相等。\n语言 实测 ${a.language} [${a.languages.join(', ')}] / 配置 ${c.language} [${c.languages.join(', ')}] · ${verdict('language')}\n地理位置实测：${g.status==='success'?`${g.latitude}, ${g.longitude} ±${g.accuracy}m`:({'not-tested':'未检测',denied:'授权被拒绝',timeout:'超时',unavailable:'不可用'}[g.status]||g.status)} · ${verdict('location')}\n定位配置：${c.location?`${c.location.latitude}, ${c.location.longitude} · 目标精度 ${c.location.accuracy??"未知"} 米`:'未指定（原生）'}\n坐标容差：各轴 ≤ ${t} 度。${result.comparison?.location?.reason||'角度容差不是精确米值或定位精度；站点固定微偏移可使不同网站读值略有不同。'}\n${result.scope}`);
}
function renderMeasured(result){
 const a=result.actual,g=a.geolocation;
 if(hasEnvironmentDraft()){resetMeasured('草稿未保存，检测不能证明草稿生效');text('check-meta',result.checkedAt+' · '+a.url+' · 对比的是已保存配置');return;}
 if($('readings'))$('readings').className='environment-rows';
 const show=(key,description)=>{const c=measurementComparison(result,key);paint('actual-'+key,'实测：'+description+' · '+c.label,c.tone);};
 show('timezone',a.timezone);show('language',a.language+' ['+a.languages.join(', ')+']');
 const labels={'not-tested':'未检测（未请求定位）',denied:'授权被拒绝，请检查当前网站位置权限',timeout:'定位超时，可重新检测',unavailable:'定位不可用'};
 if(g.status==='success')show('location',g.latitude+', '+g.longitude+' ±'+g.accuracy+'m');
 else paint('actual-location','实测：'+(labels[g.status]||g.status),g.status==='not-tested'?'neutral':'error');
 text('check-meta','实测时间：'+result.checkedAt+' · 目标：'+a.url+' · 已保存版本 '+panelState.uiState.revision);
}

async function readPolicySummary(epoch){
 let policy='未能读取';
 try{
  const {control}=await message('webRtcControl');
  const modes={disable_non_proxied_udp:'严格',default_public_interface_only:'兼容',default:'默认',default_public_and_private_interfaces:'公网和内网接口'};
  if(control.available)policy=(modes[control.policy]||'未知')+(control.levelOfControl==='controlled_by_this_extension'?'（本扩展控制）':'（由浏览器或其他策略管理）');
 }catch{}
 if(epoch===panelState.observationEpoch)text('health-policy','WebRTC 策略 · '+policy+'。仅查看设置，未测试网络泄漏。此项检查不查询出口 IP，也不验证服务器收到的语言请求头。');
}

function mountObservations() {
  on('self-check','click',()=>check(false));
  on('geo-check','click',()=>check(true));
}
