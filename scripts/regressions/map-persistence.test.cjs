const {test}=require('node:test'),assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');const {uiHarness}=require('./ui-harness.cjs');
test('failed external preference read keeps current Bright and reports it accurately',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();await u.elements.get('map-style-bright').click();await u.run('mapStyleWrite');
 const local=u.ctx.chrome.storage.local,original=local.get;local.get=async k=>{if(k==='mapStylePreference')throw Error('read denied');return original(k);};
 await u.change({mapStylePreference:{newValue:'3d'}});
 assert.equal(u.run('mapStylePreference'),'bright');assert.match(u.elements.get('map-style-status').textContent,/Bright/);assert.doesNotMatch(u.elements.get('map-style-status').textContent,/Liberty/);
});
test('storage notification cannot replace a failed local selection or its retry intent',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const local=u.ctx.chrome.storage.local,original=local.set;
 await u.elements.get('map-style-bright').click();await u.run('mapStyleWrite');
 local.set=async d=>{if('mapStylePreference'in d)throw Error('write blocked');return original(d);};
 await u.elements.get('map-style-3d').click();await u.run('mapStyleWrite');
 await u.change({mapStylePreference:{newValue:'bright'}});
 assert.equal(u.run('mapStylePreference'),'3d');assert.equal(u.elements.get('map-style-save-retry').hidden,false);
 local.set=original;await u.elements.get('map-style-3d').click();await u.run('mapStyleWrite');
 assert.equal((await local.get('mapStylePreference')).mapStylePreference,'3d');assert.equal(u.elements.get('map-style-save-retry').hidden,true);
});
test('another panel style change synchronizes selected button and iframe without saving drafts',async()=>{
 const h=harness(),a=uiHarness(h),b=uiHarness(h);await a.start();await b.start();
 b.elements.get("fold-map").open=true;await b.elements.get("fold-map").fire("toggle");
 b.elements.get('manual-lat').value='19.75';const before=JSON.stringify(b.run('uiState'));const sent=[];b.elements.get('map-frame').contentWindow.postMessage=d=>sent.push(d);
 await a.elements.get('map-style-3d').click();await a.run('mapStyleWrite');await b.change({mapStylePreference:{newValue:'3d'}});
 assert.equal(b.run('mapStylePreference'),'3d');assert.equal(b.elements.get('map-style-3d').getAttribute('aria-pressed'),'true');assert.ok(sent.some(x=>x.type==='mapStyle'&&x.style==='3d'));
 assert.equal(b.elements.get('manual-lat').value,'19.75');assert.equal(JSON.stringify(b.run('uiState')),before);
});
test('explicit current Liberty selection persists even before delayed saved Bright restore',async()=>{
 const h=harness(),u=uiHarness(h),local=u.ctx.chrome.storage.local,original=local.get;
 await local.set({mapStylePreference:'bright'});let release,entered;const gate=new Promise(r=>entered=r);
 local.get=async k=>{if(k==='mapStylePreference'){const saved=await original(k);entered();await new Promise(r=>release=r);return saved;}return original(k);};
 const loading=u.start();await gate;await u.elements.get('map-style-liberty').click();await u.run('mapStyleWrite');release();await loading;
 assert.equal(u.run('mapStylePreference'),'liberty');assert.equal((await original('mapStylePreference')).mapStylePreference,'liberty');
 local.get=original;const reopened=uiHarness(h);await reopened.start();assert.equal(reopened.run('mapStylePreference'),'liberty');
});
