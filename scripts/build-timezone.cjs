/* 固定上游、零第三方依赖的浏览器脚本构建。类型擦除使用 Node 自带实现。 */
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {stripTypeScriptTypes}=require('node:module');
const root=path.resolve(__dirname,'..');
const upstream=path.join(root,'upstream/geospoof');
const injected='src/content/injected/';
const names=['state','timezone-helpers','function-masking','date-constructor','date-getters','date-setters','date-formatting','timezone-overrides','temporal','document-overrides','iframe-patching','dom-insertion','worker-patching','worker-relay','worker-data-url'];
const paths=[...names.map(n=>injected+n+'.ts'),'src/shared/native-offset-precision.ts','src/shared/worker-payload.ts'];
const mutable=new Set(['debugEnabled','spoofingEnabled','spoofedLocation','timezoneData','settingsReceived','webrtcProtectionEnabled','preserveGeolocationPrompt','localeData','engineTimezoneMode','engineTimezoneData']);
function cut(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a+start.length);if(a<0||b<0)throw Error('上游适配锚点丢失：'+start);return s.slice(0,a)+s.slice(b);}
function adapt(id,s){
 if(id===injected+'date-constructor.ts')for(let n=2;n<=6;n++)s=s.replace('args['+n+'] ?? '+(n===2?'1':'0'),'args.length > '+n+' ? args['+n+'] : '+(n===2?'1':'0'));
 if(id===injected+'timezone-helpers.ts'){
  const point=s.indexOf('export function getLongTimezoneName');
  if(point<0)throw Error('时区名称适配锚点丢失');
  s=s.slice(0,point)+s.slice(point).replace('new OriginalDateTimeFormat("en-US", {','new OriginalDateTimeFormat(undefined, {');
  const fallback=`if (tzPart && /^GMT[+-]/.test(tzPart.value)) {
      // V8 DateCache::LocalTimezone 对超出 OS 范围的日期映射 EquivalentYear。
      // 偏移仍使用历史 tzdb；仅显示名称沿用该映射年份的夏令时状态。
      const year = date.getUTCFullYear();
      const jan = new OriginalDate(0); jan.setUTCFullYear(year,0,1);
      const leap = year%4===0 && (year%100!==0 || year%400===0);
      const recent = (leap?1956:1967)+(jan.getUTCDay()*12)%28;
      const equivalent = 2008+(recent+84-2008)%28;
      const representative = new OriginalDate(date.getTime());representative.setUTCFullYear(equivalent);
      return formatter.formatToParts(representative).find(p=>p.type === "timeZoneName")?.value ?? tzPart.value;
    }
    return tzPart?.value ?? timezoneId;`;
  s=s.replace('return tzPart?.value ?? timezoneId;',fallback);
 }
 if(id==='src/shared/worker-payload.ts')s=s.replace('new OrigDTF("en-US", { timeZone: __tz_id, timeZoneName: "long" })','new OrigDTF(undefined, { timeZone: __tz_id, timeZoneName: "long" })');
 if(id===injected+'document-overrides.ts')s=s.replace('        spoofingEnabled,','        spoofingEnabled: spoofingEnabled,');
 if(id===injected+'state.ts')s=cut(s,'// Geolocation originals','// Date prototype originals');
 if(id===injected+'iframe-patching.ts'){
  s=cut(s,'  // ── 2. Geolocation override','  // ── 4. Intl.DateTimeFormat override');
  s=cut(s,'  // ── 4b. Locale overrides','  // ── 5. Date constructor override');
  s=cut(s,'  // ── 9b. XSLT / EXSLT','/** Scan a node');
  // 保留函数结束括号；上一个 cut 同时剥离了结尾的 WebRTC 分区。
  s=s.replace('/** Scan a node','}\n\n/** Scan a node');
  s=s.replace('import { installErrorReportSanitizerOn } from "./error-report-sanitizer";','');
  s=cut(s,'import { buildPermissionsQueryOverride','import { installLastModifiedOverride');
  s=s.replace(/^import .*from "\.\/(?:xslt-overrides|locale-overrides|webrtc)";\r?\n/gm,'');
  s=cut(s,'  // ── 0. Error-report sanitizer','  // ── 1. toString masking');
  s=s.replace('  if (patchedIframeWindows.has(iframeWindow)) {','  if (iframeWindow.__ipgeoTimezoneInstalled || patchedIframeWindows.has(iframeWindow)) {');
 }
 if(id===injected+'worker-patching.ts'){
  s=s.replace('  if (OriginalSharedWorker) installSharedWorkerOverride();','  // 共享连接身份优先：内联 SharedWorker 原样执行，避免每次 Blob 包装破坏跨标签共享。');
  s=s.replace('  installServiceWorkerAnnouncer();','  // Chromium 无响应体过滤能力；不包装无收益的 ServiceWorker.register。');
 }
 return s;
}
// 只改写可变状态的代码标识符；字符串、注释和正则内容保持原样，模板表达式递归处理。
function liveBindings(source,bindings){
 let i=0,out='',prev='';
 function scan(end){let result='',depth=0;while(i<source.length){let c=source[i],n=source[i+1];
  if(end&&c==='}'&&depth===0){i++;return result+'}';}
  if(c==='"'||c==="'"){const q=c;let j=i++;while(i<source.length){if(source[i]==='\\'){i+=2;continue;}if(source[i++]===q)break;}result+=source.slice(j,i);prev='value';continue;}
  if(c==='`'){let j=i++;result+='`';while(i<source.length){c=source[i];if(c==='\\'){result+=source.slice(i,i+2);i+=2;continue;}if(c==='`'){result+='`';i++;break;}if(c==='$'&&source[i+1]==='{'){result+='${';i+=2;result+=scan(true);continue;}result+=c;i++;}prev='value';continue;}
  if(c==='/'&&(n==='/'||n==='*')){let j=i;i+=2;if(n==='/'){while(i<source.length&&source[i]!=='\n')i++;}else{const k=source.indexOf('*/',i);if(k<0)throw Error('注释未闭合');i=k+2;}result+=source.slice(j,i);continue;}
  if(c==='/'&&(!prev||['=','(',',',':','[','!','return','?',';','{','=>','||','&&'].includes(prev))){let j=i++,cls=false;while(i<source.length){c=source[i++];if(c==='\\'){i++;continue;}if(c==='[')cls=true;if(c===']')cls=false;if(c==='/'&&!cls)break;}while(/[a-z]/i.test(source[i]||'')&&i<source.length)i++;result+=source.slice(j,i);prev='value';continue;}
  if(/[A-Za-z_$]/.test(c)){let j=i++;while(i<source.length&&/[\w$]/.test(source[i]))i++;const word=source.slice(j,i);let k=i;while(/\s/.test(source[k]||'')&&k<source.length)k++;const next=source[k];
   if(bindings.has(word)&&prev!=='.'&&!(next===':'&&['{',','].includes(prev))){result+='__state.'+word;}else result+=word;
   prev=word;continue;
  }
  if(c==='{')depth++;if(c==='}')depth--;result+=c;i++;if(!/\s/.test(c))prev=c;
 }return result;}
 out=scan(false);return out;
}
function resolve(id,dep){if(dep.startsWith('@/'))return 'src/'+dep.slice(2)+'.ts';if(dep.startsWith('.'))return path.posix.normalize(path.posix.join(path.posix.dirname(id),dep))+'.ts';throw Error('禁止外部模块 '+dep);}
const adapters={
 [injected+'bootstrap.ts']:'exports.seedFromBootstrap=()=>{};',
 [injected+'locale-overrides.ts']:'exports.resolveEffectiveLocales=v=>v; exports.noteInjectedLocale=()=>{}; exports.applyReportedLocale=(self,v)=>v;',
 ['src/shared/utils/debug-logger.ts']:'exports.createLogger=()=>({trace(){},debug(){},info(){},warn(){},error(){}});',
 [injected+'settings-listener.ts']:'const hooks=[]; exports.onSettingsApplied=fn=>hooks.push(fn);exports.notify=()=>{for(const fn of hooks)fn();};'
};
const modules={...adapters},hashes={};
for(const id of paths){
 const original=fs.readFileSync(path.join(upstream,id),'utf8').replace("// Modified by PlateGate. GeoSpoof patch details in src/vendor/geospoof/PROVENANCE.json.\n",'');hashes[id]=crypto.createHash('sha256').update(original).digest('hex');
 let js=stripTypeScriptTypes(adapt(id,original),{mode:'strip'});
 const stateBindings=new Set();let prelude='';
 js=js.replace(/^\s*import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/gm,(all,spec,dep)=>{
  if(!/^\{[\s\S]*\}$/.test(spec.trim()))throw Error('不支持的静态导入 '+id+': '+spec);
  const target=resolve(id,dep),parts=spec.trim().slice(1,-1).split(',').map(x=>x.trim()).filter(Boolean);
  const fixed=[];for(const part of parts){const [name,alias=name]=part.split(/\s+as\s+/);if(target===injected+'state.ts'&&mutable.has(name)){if(alias!==name)throw Error('状态别名需审查');stateBindings.add(name);}else fixed.push(name===alias?name:name+':'+alias);}
  if(fixed.length)prelude+='const {'+fixed.join(',')+'}=require('+JSON.stringify(target)+');\n';
  if(stateBindings.size&&!prelude.includes('const __state='))prelude+='const __state=require('+JSON.stringify(injected+'state.ts')+');\n';return '';
 });
 js=liveBindings(js,stateBindings);
 const exports=[];js=js.replace(/\bexport\s+(const|let|var|function|class)\s+(\w+)/g,(_,kind,name)=>{exports.push(name);return kind+' '+name;});
 if(/^\s*(import|export)\s/m.test(js))throw Error('未处理模块语法 '+id);
 modules[id]=prelude+'\n'+js+'\n'+exports.map(n=>'Object.defineProperty(exports,'+JSON.stringify(n)+',{enumerable:true,get:()=>'+n+'});').join('\n');
 new vm.Script('(function(exports,require){'+modules[id]+'\n})',{filename:id});
}
for(const [id,s]of Object.entries(modules))for(const hit of s.matchAll(/require\("([^"]+)"\)/g))if(!modules[hit[1]])throw Error('依赖未闭合 '+id+' -> '+hit[1]);
const entry=fs.readFileSync(path.join(root,'scripts/timezone-main.entry.js'),'utf8');
const bundle='/* GeoSpoof Apache-2.0，来源及本地修改见 vendor/geospoof/PROVENANCE.json。自动生成。 */\n(()=>{\nconst __CHROMIUM__=true,__FIREFOX__=false,__SAFARI__=false;const process={env:{EVENT_NAME:"__ipgeo_timezone_settings_v1"}};\nconst modules={\n'+Object.entries(modules).map(([id,s])=>JSON.stringify(id)+':function(exports,require){\n"use strict";\n'+s+'\n}').join(',\n')+'\n};const cache=Object.create(null);function require(id){if(cache[id])return cache[id];if(!modules[id])throw Error("缺少时区模块");const out=cache[id]={};modules[id](out,require);return out;}\n'+entry+'\n})();\n';
new vm.Script(bundle,{filename:'timezone-main.js'});
const pin=require('./timezone.lock.json');
if(!require('node:util').isDeepStrictEqual(pin.sources,hashes)||pin.bundle!==crypto.createHash('sha256').update(bundle).digest('hex'))throw Error('上游模块或构建产物已变化。请核对补丁和生成结果后更新 timezone.lock.json');
const output=path.join(root,'src/timezone-main.js');
const provenance={上游:'https://github.com/GeoSpoof/geospoof',提交:'f21c84ce280ce3efbe14d04a0fd116cc1d27ed9e',增量补丁:{提交:'a17b592ae101cc70600cfdac53d466e6d63ecee0',范围:'F1/F2 Date、Intl.DateTimeFormat 和内联 Worker 构造器，function-masking 仅取 mirrorConstructorShape'},许可:'Apache-2.0',构建:'Node 内置 stripTypeScriptTypes；固定静态模块封装；未安装依赖',修改:['剥离定位、权限、语言、WebRTC、Firefox响应过滤、上游账号与网络功能','时区与本工程配置及原生状态对接','SharedWorker保留原构造器，避免破坏共享身份；此类型报告未覆盖','Chromium无同步配置预置，保留首次读取窗口','可变状态导入保持实时绑定'],上游文件SHA256:hashes,产物SHA256:crypto.createHash('sha256').update(bundle).digest('hex')};
fs.mkdirSync(path.join(root,'src/vendor/geospoof'),{recursive:true});
for(const name of ['LICENSE','NOTICE'])fs.copyFileSync(path.join(upstream,name),path.join(root,'src/vendor/geospoof',name));
fs.mkdirSync(path.join(root,'src/vendor/v8'),{recursive:true});
fs.copyFileSync(path.join(root,'upstream/v8/LICENSE'),path.join(root,'src/vendor/v8/LICENSE'));
provenance.V8历史名称映射={来源:'https://github.com/v8/v8/blob/main/src/date/date.h',参照文件SHA256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'upstream/v8/date.h'))).digest('hex'),许可:'BSD-3-Clause，见 vendor/v8/LICENSE'};
fs.writeFileSync(path.join(root,'src/vendor/geospoof/PROVENANCE.json'),JSON.stringify(provenance,null,2)+'\n');
fs.writeFileSync(output,bundle);console.log('时区脚本已构建：'+Buffer.byteLength(bundle)+' 字节；上游模块 '+paths.length+' 个。');
