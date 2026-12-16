const {test}=require('node:test'),assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');const {uiHarness}=require('./ui-harness.cjs');
test('2.2.1 map parent latest-first handshake, folded updates, reload and repeated render',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const frame=u.elements.get('map-frame'),fold=u.elements.get('fold-map'),sent=[];frame.contentWindow.postMessage=d=>sent.push(structuredClone(d));
 assert.ok(fold,'map details must have a hook');fold.open=false;
 u.run('updateLocation({...uiState,lastIPLocation:{latitude:0,longitude:0,country:"Zero"}})');
 assert.equal(sent.length,0);assert.ok(!frame.getAttribute('src'));
 u.run('updateLocation({...uiState,lastIPLocation:{latitude:12,longitude:34}})');
 const msg=u.win.listeners.message[0];assert.equal(sent.length,0);
 fold.open=true;await fold.fire('toggle');assert.equal(frame.getAttribute('src'),'map.html');assert.equal(sent.length,0);
 msg({source:frame.contentWindow,data:{type:'mapReady'}});assert.equal(sent[0].location.latitude,12);assert.equal(sent[2].visible,true);
 fold.open=false;sent.length=0;await fold.fire('toggle');assert.equal(sent[2].visible,false);
 sent.length=0;await frame.fire('load');assert.equal(sent[0].location.longitude,34);assert.equal(frame.onload,undefined);
 sent.length=0;msg({source:{},data:{type:'mapReady'}});assert.equal(sent.length,0);
 u.run('updateLocation({...uiState,lastIPLocation:null})');sent.length=0;await frame.fire('load');assert.equal(sent.length,2);assert.equal(sent[0].type,'mapStyle');assert.equal(sent[1].type,'mapVisibility');
});
