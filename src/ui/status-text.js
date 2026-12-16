export { RegionStatusText };

const RegionStatusText = (() => {
  const connections = {
    CLEANUP:['已关闭，仍有后台连接待检查','error','请到「规则」的后台脚本保护里重试关闭。'],
    OFF:['未启用','neutral','总开关关闭，请先启用。'],
    LOCAL:['内网自动排除','neutral','本机和内网使用原有设置。'],
    EXCLUDED:['已排除','neutral'],
    OUTSIDE:['本站不在使用范围内','neutral','如需在本站使用，请到「规则」的隐藏范围中添加并保存。'],
    LIMITED:['浏览器限制了部分功能','neutral'],
    LIMITED_ERROR:['浏览器限制了部分功能','error'],
    FALLBACK:['原生连接受限 · 网页脚本运行中','neutral','其他扩展的内嵌面板可能影响连接。移除面板后会尝试恢复，也可切回此标签页再检测。'],
    RESTRICTED:['浏览器限制了连接','error','网页脚本尚未确认。请关闭内嵌面板后重新连接。'],
    BLOCKED:['连接受阻','error','请检查扩展权限，保存网页内容后再重新连接。'],
    PARTIAL:['部分设置未应用','error','请检测网页实际值，并展开连接详情查看原因。'],
    CONNECTING:['正在连接…','neutral'],
    STALE:['网页已变化','neutral','请等网页加载完成后再检测。'],
    CONNECTED:['已连接','success'],
    DISCONNECTED:['未连接','neutral','请等待网页加载，必要时重新连接本页。']
  };
  const zones = {ENGINE:'浏览器已接管时区',SCRIPT:'网页时区已设置',WAITING:'等待时区确认',STALE:'时区设置已变化，请重新检测'};
  const comparisons = {
    INAPPLICABLE:['此项不适用，只显示网页读数','neutral'],
    UNKNOWN:['未确认（未测或别名尚无法确认）','neutral'],
    MATCH:['实测一致','success'], MISMATCH:['不一致','error']
  };
  function describe(model,state,draft) {
    const {connection,timezone}=model;
    let [label,tone,hint]=connections[connection];
    if(connection==='FALLBACK'&&!state.fallbackApplied){label='连接不完整 · 网页脚本待确认';tone='error';}
    if(connection==='FALLBACK'&&[state.fallbackApplied?.language,state.fallbackApplied?.location].includes(false)){label='部分网页脚本未生效';tone='error';}
    const reasons=hint?[hint]:[];
    if(connection==='FALLBACK'&&state.fallbackApplied){
      const delivery=v=>v===null?'未启用':v?'脚本已设置':'未确认';
      reasons.push('定位 · '+delivery(state.fallbackApplied.location)+'　语言 · '+delivery(state.fallbackApplied.language)+'　时区 · '+(zones[timezone]||'未确认')+'。请检测网页实际值。');
    }
    if(connection==='EXCLUDED')reasons.push('已排除 '+state.excludedRules.join('、')+' 及其子域。可在「规则」中更改。');
    if(connection==='LIMITED'||connection==='LIMITED_ERROR'){
      if(state.browserRestriction?.locale && !state.browserRestriction.timezone){
        reasons.push('浏览器未允许切换地区格式。日期和数字格式可能保持原样。反复刷新无法解除限制，请分别检测网页语言和时区。');
      }else reasons.push('浏览器拒绝了时区或地区增强。反复刷新无法解除限制，请检测网页实际值。');
      if(connection==='LIMITED_ERROR')reasons.push('另有设置未能应用，请查看上次应用结果。');
    }
    if(connection==='CONNECTED'&&zones[timezone])label+=' · '+zones[timezone];
    if(draft)reasons.push('你有未保存的修改，保存并应用后请重新检测。');
    if(model.firstLoadUnknown)reasons.push('首次加载可能读到旧设置。检测不符时，请先保存网页内容再刷新。');
    const cleanup=state.workerCleanup;
    if(cleanup?.terminatedCount)reasons.push('有 '+cleanup.terminatedCount+' 个后台脚本已停止，仍需清理连接。当前网页可继续使用。');
    if(cleanup?.unconfirmedCount)reasons.push('还有 '+cleanup.unconfirmedCount+' 个后台连接未确认断开，请重试关闭。');
    if(model.enhancementWarning)reasons.push(timezone==='SCRIPT'?'浏览器未启用增强，仍使用网页脚本设置时区。':'时区增强状态未确认，请检测网页实际值。');
    return {label,tone,reasons};
  }
  function comparison(code) {
    const [label,tone]=comparisons[code];
    return {label,tone};
  }
  return Object.freeze({describe,comparison});
})();
