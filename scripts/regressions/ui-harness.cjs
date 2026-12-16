const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
class Element{
 constructor(id='',tag='div'){this.id=id;this.tagName=tag.toUpperCase();this.value='';this.textContent='';this.checked=false;this.disabled=false;this.hidden=false;this.children=[];this.listeners={};this.attributes={};this.style={};this.contentWindow={postMessage(){}};this.classList={toggle(){},contains(){return false;},add(){},remove(){}};}
 get value(){return this._value||'';}set value(v){this._value=String(v);}
 addEventListener(t,f){(this.listeners[t]??=[]).push(f);}async fire(t){for(const f of this.listeners[t]||[])await f({target:this,preventDefault(){}});}
 setAttribute(k,v){this.attributes[k]=v;}getAttribute(k){return this.attributes[k];}append(...x){this.children.push(...x);}replaceChildren(...x){this.children=x;}focus(){}select(){}click(){return this.fire('click');}remove(){}
}
function uiHarness(h,page='sidepanel'){
 const source=fs.readFileSync(path.join(__dirname,'../../src/sidepanel.html'),'utf8');const elements=new Map();
 for(const m of source.matchAll(/<([a-z]+)\b[^>]*\bid="([^"]+)"[^>]*>/g)){const e=new Element(m[2],m[1]);elements.set(m[2],e);}
 const doc=new Element();doc.body=new Element();doc.body.dataset={page};doc.getElementById=id=>elements.get(id)||null;doc.createElement=tag=>new Element('',tag);doc.querySelectorAll=()=>[];
 const win=new Element();let storageListener;const runtimeListeners=[];
 h.chrome.runtime.sendMessage=(m,cb)=>{for(const f of runtimeListeners)f(structuredClone(m),{},()=>{});if(cb)cb();return Promise.resolve();};
 const chrome={...h.chrome,runtime:{...h.chrome.runtime,onMessage:{addListener:f=>runtimeListeners.push(f)},sendMessage:(m,cb)=>h.events.message(m,{},cb),getURL:x=>'chrome-extension://test/'+x},storage:{...h.chrome.storage,onChanged:{addListener:f=>storageListener=f}}};
 const uiEvents={};chrome.tabs={...h.chrome.tabs,...Object.fromEntries(['onActivated','onUpdated','onRemoved'].map(n=>[n,{addListener:f=>uiEvents[n]=f}]))};
 const ctx=vm.createContext({chrome,document:doc,window:win,location:{search:'?tabId=1&url=https%3A%2F%2Fexample.com%2Fa'},URL,URLSearchParams,Blob,console,setTimeout,clearTimeout,navigator:{clipboard:{writeText:async()=>{}}},confirm:()=>true});
 require('./module-fixture.cjs').load(ctx,'panel-entry.js');
 return {elements,uiEvents,ctx,run:s=>vm.runInContext(s,ctx),start:()=>doc.fire('DOMContentLoaded'),change:async c=>{await storageListener(c,'local');await h.settle();},win,doc};
}
module.exports={uiHarness,Element};
