'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const strict='disable_non_proxied_udp';
const compatible='default_public_interface_only';
const api=h=>h.chrome.privacy.network.webRTCIPHandlingPolicy;
test('Fresh profile and malformed mode never opt into protection',async()=>{
 const h=harness();delete h.local.webRtcConfig;
 let writes=0;api(h).set=()=>{writes++;throw Error('unexpected set')};
 assert.equal((await h.run('readConfiguration()')).config.webRtcConfig.globalMode,'off');
 assert.equal(h.run('normalizeWebRtcConfig({globalMode:"bad"}).globalMode'),'off');
 await h.run('applyWebRtcSettings()');
 assert.equal(writes,0);
});
test('An upgrade retains a legacy implicit strict preference only when owned',async()=>{
 const h=harness();delete h.local.webRtcConfig;
 await api(h).set({value:strict});
 assert.equal((await h.run('applyWebRtcSettings()')).effectivePolicy,strict);
 assert.equal(h.local.webRtcConfig.globalMode,'strict');
});
test('An explicit off preference clears even a previously owned legacy policy',async()=>{
 const h=harness();h.local.webRtcConfig={globalMode:'off'};
 await api(h).set({value:strict});
 await h.run('applyWebRtcSettings()');
 assert.equal((await h.run('getWebRtcState()')).effectivePolicy,'default');
 assert.equal(h.local.webRtcConfig.globalMode,'off');
});
for(const level of ['controlled_by_other_extensions','not_controllable']){
 test('WebRTC respects '+level+' and distinguishes saved from active',async()=>{
  const h=harness();let writes=0;
  api(h).get=(_,cb)=>cb({value:compatible,levelOfControl:level});
  api(h).set=()=>{writes++;throw Error('unexpected set')};
  await h.run('applyConfirmedWebRtc(7)');
  assert.equal(writes,0);
  assert.equal(h.local.webRtcApplication.state,'blocked');
  assert.equal(h.local.webRtcConfig.globalMode,'strict');
  assert.equal((await h.run('getWebRtcState()')).effectivePolicy,compatible);
 });
}
test('Success callback without actual WebRTC control fails verification',async()=>{
 const h=harness();api(h).set=(_,cb)=>cb();
 await assert.rejects(h.run('applyConfirmedWebRtc(1)'),/应用失败/);
 assert.equal(h.local.webRtcApplication.state,'error');
});
test('WebRTC ownership lost between preflight and verification is reported',async()=>{
 const h=harness();let reads=0;
 api(h).set=(_,cb)=>cb();
 api(h).get=(_,cb)=>cb(++reads===1?{value:'default',levelOfControl:'controllable_by_this_extension'}:{value:strict,levelOfControl:'controlled_by_other_extensions'});
 const result=await h.run('applyWebRtcSettings()');
 assert.equal(result.blocked,true);assert.equal(reads,2);
});
test('Upgrades retain all three explicit selections without extra revisions',async()=>{
 for(const [mode,value] of [['strict',strict],['compatible',compatible],['off','default']]){
  const h=harness();h.local.webRtcConfig={globalMode:mode};h.local.configRevision=19;
  await h.run('applyWebRtcSettings()');
  assert.equal((await h.run('getWebRtcState()')).effectivePolicy,value);
  assert.equal(h.local.configRevision,19);assert.equal(h.local.webRtcConfig.globalMode,mode);
 }
});
