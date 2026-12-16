'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {harness}=require('./runtime-harness.cjs');
const url='https://example.com/a';
const data={url,origin:'https://example.com',latitude:0,longitude:0,accuracy:50,languages:['ja-JP','ja']};
function page(){
 const h=harness();
 const context=vm.createContext({location:new URL(url),navigator:Object.create({language:'en-US'}),setTimeout});
 vm.runInContext('self=top=globalThis',context);
 return {nav:context.navigator,apply:vm.runInContext('('+h.run('fallbackSpoofMainWorld.toString()')+')',context)};
}
test('Fallback independently applies zero coordinates and languages, then restores descriptors',async()=>{
 const {nav,apply}=page();
 apply(data);
 assert.equal(nav.language,'ja-JP');assert.deepEqual([...nav.languages],data.languages);
 const p=await new Promise(resolve=>nav.geolocation.getCurrentPosition(resolve));
 assert.equal(p.coords.latitude,0);assert.equal(p.coords.longitude,0);
 apply({...data,languages:null,latitude:35});
 assert.equal(nav.language,'en-US');
 assert.equal((await new Promise(r=>nav.geolocation.getCurrentPosition(r))).coords.latitude,35);
 apply(null);
 assert.equal(Object.hasOwn(nav,'geolocation'),false);
});
test('Late cleanup preserves a page replacement and ignores obsolete document URLs',()=>{
 const {nav,apply}=page();
 apply(data);apply({...data,url:url+'/b',languages:['es']});
 assert.equal(nav.language,'ja-JP');
 Object.defineProperty(nav,'language',{value:'page',configurable:true});
 apply(null);assert.equal(nav.language,'page');
});
test('Cleanup cancels outstanding watches',async()=>{
 const {nav,apply}=page();apply(data);
 let count=0;
 const watch=nav.geolocation.watchPosition(()=>count++);
 nav.geolocation.clearWatch(watch);
 nav.geolocation.watchPosition(()=>count++);
 apply(null);await new Promise(r=>setTimeout(r,10));assert.equal(count,0);
});
test('Recovery messages are bound to extension, frame, document, URL and budget',()=>{
 const h=harness();h.chrome.runtime.id='local';
 h.run("fallbackSpoofTabs.set(1,'https://example.com/a');fallbackDetails.set(1,{documentId:'doc',remaining:1,next:0})");
 const send=h.run('acceptFrameChange'),sender={id:'local',frameId:0,documentId:'doc',url,tab:{id:1}};
 for(const patch of [{id:'other'},{frameId:1},{documentId:'old'},{url:url+'/old'},{tab:{id:1,pendingUrl:url}}])assert.equal(send({...sender,...patch}),false);
 assert.equal(send(sender),true);assert.equal(send(sender),false);
 h.events.removed(1);assert.equal(h.run('fallbackDetails.size+fallbackSpoofTabs.size'),0);
});
test('Suspension ledger stores only tab ids and drops closed tabs',async()=>{
 const session={fallbackTabIds:[1,5]};const h=harness(session);
 await h.run('restoreFallbackTabs()');assert.equal(h.run('fallbackSpoofTabs.get(1)'),url);
 assert.equal(JSON.stringify(session.fallbackTabIds),'[1]');
 h.events.removed(1);await h.settle();assert.equal(JSON.stringify(session.fallbackTabIds),'[]');
});

test('Closing a tab before queued reconciliation cannot recreate reload guards',async()=>{
 const h=harness();
 const pending=h.run("reconcileTabEnvironment(1,'https://example.com/a',{skipHeaderSync:true})");
 h.tabs.delete(1);
 h.events.removed(1);
 await pending;await h.settle();
 assert.equal(h.run('navigationCounts().reloadGuards'),0);
 assert.equal(h.run('debuggerStateByTab.has(1)'),false);
});

test('Late detach and direct attach after removal leave no per-tab state',async()=>{
 const h=harness();h.tabs.delete(1);h.events.removed(1);
 await h.run("reconcileTabEnvironment(1,'https://example.com/a',{skipHeaderSync:true})");
 await h.run('ensureDebuggerAttached(1)');
 await h.settle();
 assert.equal(h.run('navigationCounts().reloadGuards'),0);
 assert.equal(h.run('debuggerStateByTab.has(1)'),false);
});
