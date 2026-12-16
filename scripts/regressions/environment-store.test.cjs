'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const fs=require('node:fs');
const path=require('node:path');

test('Pure policy has no storage dependency and does not mutate language lists',()=>{
 const h=harness();
 const source=fs.readFileSync(path.join(__dirname,'../../src/background/environment.js'),'utf8');
 assert.doesNotMatch(source,/chrome\.|\bfetch\(/);
 assert.equal(h.run('normalizeLanguageConfig({language:"fr",languages:Object.freeze(["en"])}).languages.join(",")'),'fr,en');
});
test('One read per decision, with the same settings in the editor and page, no preset payload',async()=>{
 const h=harness(),reads=[],get=h.chrome.storage.local.get;
 h.local.configRevision=42;
 h.local.lastIPLocation={timezone:'Asia/Tokyo',latitude:0,longitude:0};
 h.local.lastLocation={timezone:'Europe/Paris'};
 h.local.locationPresets=[{name:'private'}];
 h.chrome.storage.local.get=keys=>{reads.push(keys);return get(keys)};
 const ctx=await h.run('EnvironmentStore.forUrl("https://example.com")');
 assert.equal(reads.length,1);assert.ok(!reads[0].includes('locationPresets'));
 assert.equal(ctx.profile.timezone,'Asia/Tokyo');assert.equal(ctx.profile.revision,42);
 assert.equal((await h.run('getTimezoneState()')).effectiveTimezone,ctx.profile.timezone);
 reads.length=0;const state=await h.run('handleV2({op:"snapshot"})');
 assert.equal(reads.length,1);assert.equal(state.revision,42);
 assert.equal(JSON.stringify(state.config.languageConfig),JSON.stringify(ctx.snapshot.languageConfig));
});
test('A changed IP or revision invalidates an outstanding page measurement',async()=>{
 for(const key of ['configRevision','lastIPLocation']){
  const h=harness();
  h.chrome.scripting.executeScript=async()=>{h.local[key]=key==='configRevision'?4:{timezone:'Asia/Tokyo'};return [{result:{url:h.tabs.get(1).url}}]};
  await assert.rejects(h.run('runSelfCheck(1,"https://example.com/a")'),/已变化/);
 }
});
test('Wake up applies current policy without writing old language or timezone back',async()=>{
 const h=harness(),writes=[],set=h.chrome.storage.local.set;
 h.chrome.storage.local.set=v=>{writes.push(...Object.keys(v));return set(v)};
 h.run('updateGeolocation=async()=>({ok:true})');
 await h.run('initializeExtension()');
 assert.ok(!writes.some(k=>['languageConfig','timezoneConfig'].includes(k)));
 assert.ok(h.attached.has(1));
});
test('Header bursts coalesce, changes during I/O run afterwards, disable is a barrier',async()=>{
 const h=harness(),seen=[];let finish;
 h.chrome.declarativeNetRequest.updateDynamicRules=(o,cb)=>{
  seen.push(o.addRules?.[0]?.action.requestHeaders[0].value||'off');
  if(seen.length===1)finish=cb;else cb();
 };
 const language=v=>h.local.languageConfig={enabled:true,language:v,languages:[v],acceptLanguage:v};
 language('ja');const sync=()=>h.run('syncLanguageHeaderRulesFromStorage()');
 const first=sync();assert.equal(sync(),first);await h.settle();
 language('de');const second=sync();language('fr');assert.equal(second,sync());
 const clear=h.run('clearLanguageHeaderRules()');finish();
 await Promise.all([first,second,clear]);assert.deepEqual(seen,['ja','fr','off']);
});
test('Legacy privileged readers and manual operations reject web senders',()=>{
 const h=harness();h.chrome.runtime.getURL=()=> 'chrome-extension://sample/';
 for(const action of ['manualUpdate','getManualLocation','attachEnvironmentTab','v2']){
  let reply;h.events.message({action,tabId:1,op:'snapshot'},{url:'https://example.com/',tab:{id:1}},r=>reply=r);
  assert.equal(reply.status,'error');
 }
 assert.equal(h.attached.size,0);
});
test('Navigation during identity lookup prevents a stale refresh from touching the next page',async()=>{
 const h=harness();
 h.run('attachedTabIds.add(1);globalThis.commands=0;configureDebuggerSession=async()=>{commands++;return []}');
 h.chrome.tabs.changed=()=>{h.tabs.get(1).url='https://example.org/next'};
 h.run('readNativeIdentity=async()=>{chrome.tabs.changed();return {}}');
 await h.run('refreshDebuggerEnvironment()');
 assert.equal(h.run('commands'),0);
});
test('Policy excludes local and user-excluded sites even with a configured profile',async()=>{
 const h=harness();h.local.excludedDomains=['excluded.test'];h.local.lastIPLocation={timezone:'Asia/Tokyo'};
 for(const url of ['http://localhost/','https://sub.excluded.test/']){
  const c=await h.run('EnvironmentStore.forUrl('+JSON.stringify(url)+')');
  assert.equal(c.active,false);assert.equal(c.applicability.timezone,false);
 }
});
test('Browser refusal of locale stays visible and is distinguished from timezone',()=>{
 const h=harness(),ui=require('node:vm').runInNewContext(require('./module-fixture.cjs').fixtureSource('ui/status-text.js')+'\nRegionStatusText');
 const browserRestriction=h.run('browserTrustRestriction({failures:["Emulation.setLocaleOverride: BROWSER_TRUST_RESTRICTED: blocked"]})');
 assert.equal(browserRestriction.only,true);assert.equal(browserRestriction.timezone,false);assert.equal(browserRestriction.locale,true);
 const details=ui.describe({connection:'LIMITED',timezone:'SCRIPT'},{browserRestriction},false);
 assert.match(details.reasons.join(' '),/日期和数字/);
});
test('Header queue recovers after a failed write without replaying the old preference',async()=>{
 const h=harness(),seen=[];
 h.chrome.declarativeNetRequest.updateDynamicRules=(o,cb)=>{
  seen.push(o.addRules[0].action.requestHeaders[0].value);
  if(seen.length===1)h.chrome.runtime.lastError={message:'simulated failure'};
  cb();h.chrome.runtime.lastError=null;
 };
 const sync=lang=>{h.local.languageConfig={enabled:true,language:lang,languages:[lang],acceptLanguage:lang};return h.run('syncLanguageHeaderRulesFromStorage()')};
 await assert.rejects(sync('fr'),/simulated failure/);await sync('ja');
 assert.deepEqual(seen,['fr','ja']);
});
