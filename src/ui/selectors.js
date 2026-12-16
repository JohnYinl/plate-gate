import { $, checked, chooseOptions, markDirty, notice, on, value } from '../sidepanel.js';

export { mountSelectors };

const commonZones={UTC:'协调世界时', 'America/Los_Angeles':'美国 · 洛杉矶', 'America/New_York':'美国 · 纽约', 'America/Chicago':'美国 · 芝加哥', 'Europe/London':'英国 · 伦敦', 'Europe/Berlin':'德国 · 柏林', 'Europe/Paris':'法国 · 巴黎', 'Asia/Shanghai':'中国 · 上海 北京', 'Asia/Hong_Kong':'中国 · 香港', 'Asia/Tokyo':'日本 · 东京', 'Asia/Seoul':'韩国 · 首尔', 'Asia/Singapore':'新加坡', 'Australia/Sydney':'澳大利亚 · 悉尼'};
function timezoneEntries(){
 let available=[];try{available=Intl.supportedValuesOf('timeZone');}catch{}
 return [...new Set([...Object.keys(commonZones),...available])].map(z=>{
  let friendly=commonZones[z];if(!friendly)try{friendly=new Intl.DateTimeFormat('zh-CN',{timeZone:z,timeZoneName:'longGeneric'}).formatToParts(new Date()).find(p=>p.type==='timeZoneName')?.value;}catch{}
  return [z,(friendly||z.split('/')[0])+' · '+z];
 });
}
const languagePresets=[['zh-CN','简体中文','zh'],['zh-TW','繁體中文（台灣）','zh'],['zh-HK','繁體中文（香港）','zh'],['en-US','English（美国）','en'],['en-GB','English（英国）','en'],['ja-JP','日本語','ja'],['ko-KR','한국어','ko'],['fr-FR','Français','fr'],['de-DE','Deutsch','de'],['es-ES','Español','es'],['it-IT','Italiano','it'],['pt-BR','Português（巴西）','pt'],['ru-RU','Русский','ru'],['ar-SA','العربية','ar'],['hi-IN','हिन्दी','hi']];
function populateSelectors(){
 const entries=timezoneEntries();chooseOptions('timezones',entries,'有效 IANA 时区');chooseOptions('timezone-picker',entries,'选择时区');chooseOptions('language-preset',languagePresets.map(([v,n])=>[v,n]),'选择常用语言（也可自定义）');
}

function mountSelectors() {
  on('timezone-search','input',()=>{const q=$('timezone-search').value.trim().toLowerCase();chooseOptions('timezone-picker',timezoneEntries().filter(([z,n])=>(z+' '+n).toLowerCase().includes(q)),'选择匹配时区');});
  on('timezone-picker','change',()=>{if(!$('timezone-picker').value)return;value('timezone',$('timezone-picker').value);checked('timezone-enabled',true);value('timezone-mode','manual');markDirty('environment');notice('已选择固定时区；保存后生效。');});
  on('language-preset','change',()=>{const p=languagePresets.find(x=>x[0]===$('language-preset').value);if(!p)return;checked('language-enabled',true);value('language',p[0]);value('languages',p[0]+','+p[2]+(p[2]==='en'?'':',en'));value('accept-language',p[0]+','+p[2]+';q=0.9'+(p[2]==='en'?'':',en;q=0.8'));markDirty('environment');});
  on('language-search','input',()=>{const q=$('language-search').value.trim().toLowerCase();chooseOptions('language-preset',languagePresets.filter(p=>p.join(' ').toLowerCase().includes(q)).map(([v,n])=>[v,n]),'选择常用语言');});
  populateSelectors();
}
