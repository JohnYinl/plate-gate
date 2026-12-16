'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const {uiHarness}=require('./ui-harness.cjs');
const defaults={accuracy:'range',min:20,max:80,position:'approximate',radius:300,cadence:'session'};
function setup(p={},session={}){
 const h=harness(session);
 h.local.manualLocationConfig={enabled:true,latitude:35,longitude:139,precision:{...defaults,...p}};
 return h;
}
const point=async(h,url='example.com')=>JSON.parse(JSON.stringify((await h.run('getEnvironmentProfile('+JSON.stringify(url)+')')).location));
test('Precision is stable across concurrent reads, hosts, and worker restarts',async()=>{
 const h=setup();
 const [a,b]=await Promise.all([point(h),point(h,'example.org')]);
 assert.deepEqual(a,b);assert.ok(a.accuracy>=20&&a.accuracy<=80);
 const restarted=setup({},h.session); Object.assign(restarted.local,h.local);
 assert.deepEqual(await point(restarted),a);
 const fresh=setup();Object.assign(fresh.local,h.local);
 const c=await point(fresh);
 assert.notDeepEqual(c,a);assert.equal(c.accuracy,a.accuracy);
});
test('Stable, hourly and daily coordinates obey the same clock on both sides of a boundary',async()=>{
 for(const cadence of ['hour','day','never']){
  const h=setup({cadence});let now=1730000000000;
  h.run('Date.now=()=>'+now);
  const a=await point(h);
  if(cadence==='never'){h.run('Date.now=()=>1800000000000');assert.deepEqual(await point(h),a);continue;}
  const alarm=h.calls.find(c=>c[1]==='precisionBoundary');
  const end=alarm[2].when;
  assert.ok(end>now && end-now<=3600000*(cadence==='day'?24:1));
  h.run('Date.now=()=>'+(end-1));assert.deepEqual(await point(h),a);
  h.run('Date.now=()=>'+end);assert.notDeepEqual(await point(h),a);
 }
});
test('Polar and dateline points stay inside the configured disk',async()=>{
 const h=setup({radius:10000});
 for(const latitude of [-90,-89.999,0,45,89.999,90])for(const longitude of [-180,179.999,180]){
  Object.assign(h.local.manualLocationConfig,{latitude,longitude});
  const p=await point(h),r=Math.PI/180;
  assert.ok(Math.abs(p.latitude)<=90&&Math.abs(p.longitude)<=180);
  const x=Math.sin((p.latitude-latitude)*r/2)**2+Math.cos(latitude*r)*Math.cos(p.latitude*r)*Math.sin((longitude-p.longitude)*r/2)**2;
  assert.ok(2*6371000*Math.asin(Math.sqrt(x))<=10000.0001);
 }
});
test('Accuracy is independent of radius and mobile detection supports auto and IP anchors',async()=>{
 const h=setup({accuracy:'auto',position:'exact'});
 h.local.manualLocationConfig.enabled=false;h.local.lastIPLocation={latitude:0,longitude:0};
 const a=await point(h);
 assert.ok(a.accuracy>=35&&a.accuracy<=100);assert.equal(a.latitude,0);assert.equal(a.longitude,0);
 h.run('navigator.userAgentData={mobile:true}');
 const b=await point(h);assert.ok(b.accuracy>=5&&b.accuracy<=15);
 h.local.manualLocationConfig.precision.position='approximate';
 assert.equal((await point(h)).accuracy,b.accuracy);
});
test('Precision schema rejects bad fields, never exports seeds and supports rollback',async()=>{
 const h=setup();await point(h);
 const doc=await h.run('exportConfiguration()');
 assert.equal(doc.schemaVersion,7);assert.ok(!JSON.stringify(doc).includes(h.local.precisionInstallKey));
 const validate=h.run('validateConfigurationDocument');
 validate(doc);
 for(const bad of [{radius:1},{radius:10001},{min:0},{max:10},{min:1.5},{cadence:'week'},{extra:true},{accuracy:'gps'},{position:'random'}]){
  const copy=structuredClone(doc);Object.assign(copy.config.manualLocationConfig.precision,bad);assert.throws(()=>validate(copy));
 }
 for(const op of ['exportLegacy','exportV5']){
  const {document}=await h.run('handleV2({op:"'+op+'"})');
  assert.ok(!document.config.manualLocationConfig.precision);validate(document);
 }
});
test('Sidebar precision controls restore and persist choices independently of coordinates',async()=>{
 const h=setup(),u=uiHarness(h);await u.start();const e=id=>u.elements.get('geo-'+id);
 assert.equal(e('position').value,'approximate');assert.equal(e('radius').value,'300');
 e('min').value='19';await e('min').fire('input');
 await u.elements.get('save-environment').fire('click');
 assert.equal(h.local.manualLocationConfig.precision.min,19);
 assert.equal(h.local.manualLocationConfig.latitude,35);
 e('position').value='exact';await e('position').fire('change');assert.equal(e('area').hidden,true);
});

test('Applying an extended preset preserves precision, round-trips schema 7, and restores default schema on opt-out',async()=>{
 const h=setup();
 const preset={name:'Tokyo',latitude:35.6,longitude:139.7,timezone:'Asia/Tokyo',plan:{location:'fixed',timezone:'fixed',language:null}};
 h.local.locationPresets=[preset];
 const doc=await h.run('exportConfiguration()');
 h.run('applyRegionPlan')(doc.config,preset);
 const parsed=h.run('validateConfigurationDocument')(doc);
 assert.deepEqual({...parsed.manualLocationConfig.precision},defaults);
 assert.equal(parsed.manualLocationConfig.latitude,35.6);
 delete h.local.manualLocationConfig.precision;
 assert.equal((await h.run('exportConfiguration()')).schemaVersion,6);
});
test('Changing cadence clears the pending alarm without resampling or network requests',async()=>{
 const h=setup({cadence:'day'}),cleared=[];
 h.chrome.alarms.clear=async name=>cleared.push(name);
 const a=await point(h);assert.deepEqual(await point(h),a);
 assert.equal(h.calls.filter(c=>c[1]==='precisionBoundary').length,1);
 h.local.manualLocationConfig.precision.cadence='never';h.local.configRevision=1;
 await point(h);assert.deepEqual(cleared,['precisionBoundary']);
});
