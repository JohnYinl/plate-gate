const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');
const copy=x=>JSON.parse(JSON.stringify(x));
function atomicHarness(){
 const h=harness(); const rules={dynamic:[],session:[]},trace=[];let failure=null;
 for(const [set,method] of [['dynamic','updateDynamicRules'],['session','updateSessionRules']]){
  h.chrome.declarativeNetRequest[method]=(options,cb)=>{
   const before=copy(rules), entry={set,options:copy(options),before};trace.push(entry);
   const next=[...rules[set].filter(r=>!options.removeRuleIds?.includes(r.id)),...copy(options.addRules||[])];
   const error=failure?.(set,options)||(new Set(next.map(r=>r.id)).size!==next.length?'TEST_DUPLICATE_ID':null);
   // Model the documented native transaction: errors commit NOTHING, including removals.
   if(!error)rules[set]=next;
   entry.error=error||null;entry.after=copy(rules);
   h.chrome.runtime.lastError=error?{message:error}:null;cb();h.chrome.runtime.lastError=null;
  };
 }
 h.chrome.i18n={getAcceptLanguages:async()=>['fr-CA','fr','de-DE','de']};
 const apply=(mode='all',language='en-US',enabled=true)=>h.run(`applyLanguageHeaderRules({enabled:${enabled},language:${JSON.stringify(language)},languages:[${JSON.stringify(language)}]},true,{mode:${JSON.stringify(mode)},domains:['example.com'],excludedDomains:[]})`);
 return {...h,rules,trace,apply,fail:fn=>failure=fn};
}
test('DNR native preference read keeps old private/public IDs live until constructed',async()=>{
 const h=atomicHarness();await h.apply();const old=copy(h.rules);h.trace.length=0;let release;
 h.chrome.i18n.getAcceptLanguages=()=>new Promise(r=>release=r);
 const task=h.apply('all','ja-JP');await h.settle();
 assert.deepEqual(h.rules,old);assert.equal(h.trace.length,0);
 release(['de-DE','de']);await task;
 assert.equal(h.trace.filter(x=>x.set==='dynamic').length,1);
 assert.equal(h.trace[0].options.removeRuleIds.length,4);assert.equal(h.trace[0].options.addRules.length,4);
});
test('DNR same-set replace failure retains complete old rules and rejects',async()=>{
 for(const mode of ['all','custom']){
  const h=atomicHarness();await h.apply(mode);const old=copy(h.rules);h.trace.length=0;
  h.fail((set,o)=>o.addRules?.length?'TEST_ADD_FAILED':null);
  await assert.rejects(h.apply(mode,'ja-JP'),/TEST_ADD_FAILED/);assert.deepEqual(h.rules,old);
  assert.equal(h.trace.length,1);assert.equal(h.trace[0].options.removeRuleIds?.length,4);
 }
});
test('DNR custom atomic replacement has no duplicate or stale rules',async()=>{
 const h=atomicHarness();await h.apply('custom');h.trace.length=0;await h.apply('custom','ja-JP');
 assert.equal(h.rules.session.length,4);assert.equal(h.rules.dynamic.length,0);
 assert.equal(h.rules.session.find(r=>r.priority===1).action.requestHeaders[0].value,'ja-JP');
 assert.equal(h.trace[0].options.removeRuleIds.length,4);
});
test('DNR cross-set target add failure keeps origin untouched in both directions',async()=>{
 for(const [origin,target,targetSet] of [['all','custom','session'],['custom','all','dynamic']]){
  const h=atomicHarness();await h.apply(origin);const old=copy(h.rules);h.trace.length=0;
  h.fail((set,o)=>set===targetSet&&o.addRules?.length?'TEST_TARGET_FAILED':null);
  await assert.rejects(h.apply(target,'ja-JP'),/TEST_TARGET_FAILED/);assert.deepEqual(h.rules,old);assert.equal(h.trace.length,1);
 }
});
test('DNR cross-set installs target before removing origin and leaves no residuals',async()=>{
 for(const [origin,target,sourceSet,targetSet] of [['all','custom','dynamic','session'],['custom','all','session','dynamic']]){
  const h=atomicHarness();await h.apply(origin);h.trace.length=0;await h.apply(target,'ja-JP');
  assert.equal(h.rules[sourceSet].length,0);assert.equal(h.rules[targetSet].length,4);
  assert.equal(h.trace[0].set,targetSet);assert.equal(h.trace[0].after[sourceSet].length,4);
  assert.equal(h.trace[1].before[targetSet].length,4);
 }
});
test('DNR cross-set cleanup failure retains protection and explicitly reports incomplete switch',async()=>{
 for(const [origin,target,sourceSet,targetSet] of [['all','custom','dynamic','session'],['custom','all','session','dynamic']]){
  const h=atomicHarness();await h.apply(origin);const old=copy(h.rules[sourceSet]);h.trace.length=0;
  h.fail((set,o)=>set===sourceSet&&!o.addRules?.length?'TEST_REMOVE_FAILED':null);
  await assert.rejects(h.apply(target,'ja-JP'),/LANGUAGE_RULE_SWITCH_INCOMPLETE.*TEST_REMOVE_FAILED/);
  assert.deepEqual(h.rules[sourceSet],old);assert.equal(h.rules[targetSet].length,4);
  assert.equal(h.trace.length,2,'do not blindly replay or rollback a failed native write');
 }
});
test('DNR native read failure never touches existing rules',async()=>{
 const h=atomicHarness();await h.apply();const old=copy(h.rules);h.trace.length=0;
 h.chrome.i18n.getAcceptLanguages=async()=>{throw Error('TEST_NATIVE_READ_FAILED');};
 await assert.rejects(h.apply('custom'),/TEST_NATIVE_READ_FAILED/);assert.deepEqual(h.rules,old);assert.equal(h.trace.length,0);
});
test('DNR disabled removal failure rejects after debugger detach, not pretend success',async()=>{
 for(const set of ['dynamic','session']){
  const h=atomicHarness();await h.apply(set==='dynamic'?'all':'custom');const old=copy(h.rules[set]);
  h.attached.add(1);h.run('attachedTabIds.add(1)');
  h.fail((s,o)=>{assert.equal(h.attached.size,0,'detach precedes removal');return s===set?'TEST_DISABLE_REMOVE_FAILED':null;});
  await assert.rejects(h.run('setExtensionEnabled(false)'),/TEST_DISABLE_REMOVE_FAILED/);
  assert.deepEqual(h.rules[set],old);assert.equal(h.local.extensionEnabled,false);
  h.fail(()=>null);await h.run('setExtensionEnabled(false)');assert.deepEqual(h.rules,{dynamic:[],session:[]});
 }
});
test('DNR language off removes both sets and empty custom scope has no ghost rules',async()=>{
 const h=atomicHarness();await h.apply();await h.apply('all','en-US',false);assert.deepEqual(h.rules,{dynamic:[],session:[]});
 await h.apply();h.tabs.clear();await h.apply('custom');assert.deepEqual(h.rules,{dynamic:[],session:[]});
});
test('DNR queue keeps old rules during suspended read and serializes later replacement',async()=>{
 const h=atomicHarness();h.local.languageConfig={enabled:true,language:'en-US',languages:['en-US']};
 await h.run('syncLanguageHeaderRulesFromStorage()');const old=copy(h.rules);h.trace.length=0;let release,reads=0;
 h.chrome.i18n.getAcceptLanguages=()=>++reads===1?new Promise(r=>release=r):Promise.resolve(['fr-CA','fr']);
 const first=h.run('syncLanguageHeaderRulesFromStorage()');await h.settle();
 h.local.languageConfig={enabled:true,language:'ja-JP',languages:['ja-JP']};const second=h.run('syncLanguageHeaderRulesFromStorage()');await h.settle();
 assert.equal(reads,1);assert.deepEqual(h.rules,old);assert.equal(h.trace.length,0);
 release(['fr-CA','fr']);await Promise.all([first,second]);assert.equal(reads,2);
 assert.equal(h.rules.dynamic.find(r=>r.priority===1).action.requestHeaders[0].value,'ja-JP');
});
test('DNR failed configuration switch is saved but visibly pending error through production message',async()=>{
 const h=atomicHarness();h.local.languageConfig={enabled:true,language:'en-US',languages:['en-US']};
 await h.run('syncLanguageHeaderRulesFromStorage()');const snapshot=await h.run('readConfiguration()');
 const config=copy(snapshot.config);config.siteScopeConfig={mode:'custom',domains:['example.com'],excludedDomains:[]};
 h.fail((set,o)=>set==='dynamic'&&!o.addRules?.length?'TEST_REMOVE_FAILED':null);
 const result=await new Promise(resolve=>h.events.message({action:'v2',op:'commit',config,revision:snapshot.revision,applyOpenTabs:true},{},resolve));
 assert.equal(result.status,'error');assert.equal(result.saved,true);assert.equal(result.pendingApplication.state,'error');
 assert.equal(h.local.pendingApplication.state,'error');assert.equal(h.rules.dynamic.length,4);assert.equal(h.rules.session.length,4);
});
module.exports={atomicHarness,copy};
