// 本地入口：上游时区算法与本工程配置协议的唯一接合点，构建后进入 timezone-main.js。
if(globalThis.__ipgeoTimezoneInstalled)return;
const base='src/content/injected/';
const state=require(base+'state.ts');
const helpers=require(base+'timezone-helpers.ts');
const masking=require(base+'function-masking.ts');
const nativeDTF=state.OriginalDateTimeFormat;
const applyCallbacks=require(base+'settings-listener.ts');
let revision=-1,sequence=-1,mode="waiting";
const eventName='__ipgeo_timezone_settings_v1',ackName='__ipgeo_timezone_ack_v1';
Object.defineProperty(globalThis,'__ipgeoTimezoneInstalled',{value:true,enumerable:false,configurable:false,writable:false});
function ack(){nativeDispatch.call(window,new CustomEvent(ackName,{detail:JSON.stringify({sequence,mode})}));}
const nativeAdd=EventTarget.prototype.addEventListener,nativeDispatch=EventTarget.prototype.dispatchEvent;
function apply(raw){
 let p;try{p=JSON.parse(raw);}catch{return;}
 if(!p||!Number.isSafeInteger(p.revision)||!Number.isSafeInteger(p.sequence)||p.revision<revision||p.revision===revision&&p.sequence<sequence)return;
 if(typeof p.enabled!=='boolean'||typeof p.timezone!=='string'||p.timezone.length>128)return;
 const active=p.enabled&&!!p.timezone;
 if(active){try{new nativeDTF('en',{timeZone:p.timezone});}catch{return;}}
 revision=p.revision;sequence=p.sequence;const requestedNative=p.nativeEnhancement===true;
 const tz=active?{identifier:p.timezone,offset:0,dstOffset:0}:null;
 const owned=active&&p.nativeSettled===true&&p.nativeApplied===true&&helpers.engineReportsZone(p.timezone);
 state.setEngineTimezoneMode(active&&requestedNative);
 state.setEngineTimezoneData(owned?tz:null);state.setTimezoneData(owned?null:tz);
 state.setLocaleData(null);state.setSpoofingEnabled(active);state.setSettingsReceived(true);
 mode=!active?'native':owned?'engine':'js';
 applyCallbacks.notify();ack();
}
nativeAdd.call(window,eventName,event=>{if(typeof event.detail==='string')apply(event.detail);});
masking.initFunctionMasking();
require(base+'date-constructor.ts').installDateConstructor();
require(base+'timezone-overrides.ts').installTimezoneOverrides();
require(base+'date-getters.ts').installDateGetterOverrides();
require(base+'date-setters.ts').installDateSetterOverrides();
require(base+'date-formatting.ts').installDateFormattingOverrides();
require(base+'temporal.ts').installTemporalOverrides();
require(base+'document-overrides.ts').installDocumentOverrides();
let ownTop=true;try{void window.top.location.href;}catch{ownTop=false;}
if(ownTop){require(base+'iframe-patching.ts').installIframePatching();require(base+'dom-insertion.ts').installDomInsertionWrapping();require(base+'worker-patching.ts').installWorkerPatching();}
ack();
