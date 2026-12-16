const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {harness}=require('./maplibre.test.cjs');
const fixture=name=>JSON.parse(fs.readFileSync(path.join(__dirname,'../../tests/fixtures/map',name+'.json')));
const ids=['highway-shield-non-us','highway-shield-us-interstate','road_shield_us'];
test('production style path rejects null shield lengths without native evaluator warnings and keeps valid routes',async()=>{
 // ln is the featureFilter export of the pinned, unchanged 6.9.0 shared module.
 const {ln:featureFilter}=await import('../../src/vendor/maplibre-6.9.0/maplibre-gl-shared.mjs');
 const warnings=[],warn=console.warn;console.warn=(...a)=>warnings.push(a.join(' '));
 try{for(const choice of ['liberty','bright','3d']){
  const h=harness();h.send({type:'mapStyle',style:choice});h.send({type:'mapVisibility',visible:true});const m=h.maps[0];
  const raw=fixture(choice==='3d'?'liberty':choice),before=JSON.stringify(raw);
  const style=m.styleOptions?.transformStyle?.(undefined,raw)||raw;
  for(const id of ids){const l=style.layers.find(l=>l.id===id),f=featureFilter(l.filter,`layers[${id}].filter`);
   const network=id==='highway-shield-non-us'?'fr-road':id==='road_shield_us'?'us-highway':'us-interstate';
   for(const ref_length of [undefined,null,'2',false,{},[],7])assert.equal(f.filter({zoom:15},{type:2,properties:{network,ref_length}}),false);
   for(const ref_length of [1,2,6])assert.equal(f.filter({zoom:15},{type:2,properties:{network,ref_length}}),true);
   assert.equal(f.filter({zoom:15},{type:1,properties:{network,ref_length:2}}),false);
  }
  assert.equal(JSON.stringify(raw),before,'upstream fixture is not mutated');
  assert.deepEqual(style.layers.filter(l=>!ids.includes(l.id)),raw.layers.filter(l=>!ids.includes(l.id)));
  assert.equal(style.sprite,raw.sprite);assert.deepEqual(style.sources,raw.sources);
 }
 assert.deepEqual(warnings,[]);
 }finally{console.warn=warn;}
});
test('production missing-image resolver supplies three distinct visible icons, leaves unknowns, existing sprites and stale instances alone',()=>{
 const h=harness();h.send({type:'mapVisibility',visible:true});const m=h.maps[0],images=new Map(),calls=[];
 m.hasImage=id=>images.has(id);m.addImage=(id,image,options)=>{images.set(id,image);calls.push({id,image,options});};
 const sprite=fixture('sprite');
 for(const id of ['swimming_pool','gate','bicycle_parking']){
  assert.equal(sprite[id],undefined,'captured upstream really lacks this icon');
  m.resolver?.(id);assert.ok(images.has(id),id+' must resolve before MapLibre warns');
  const {image,options}=calls.at(-1);assert.equal(image.data.length,image.width*image.height*4);assert.equal(options.pixelRatio,2);
  const alpha=Array.from(image.data).filter((v,i)=>i%4===3&&v>0).length;assert.ok(alpha>100&&alpha<image.width*image.height,'visible non-placeholder glyph');
  m.resolver(id);assert.equal(calls.filter(c=>c.id===id).length,1);
 }
 assert.equal(new Set(calls.map(c=>Buffer.from(c.image.data).toString('base64'))).size,3);
 const count=calls.length;for(const id of ['unknown_icon','__proto__','swimming'])m.resolver(id);assert.equal(calls.length,count);
 h.send({type:'mapStyle',style:'bright'});images.delete('gate');m.resolver('gate');assert.equal(calls.length,count,'disposed renderer ignored');
});
for(const id of ['ice_rink','sports_centre','bollard','office'])test('现场缺图 '+id+' 使用可见语义图标且不覆盖已有图片或写入旧地图',()=>{
 const h=harness();h.send({type:'mapVisibility',visible:true});const m=h.maps[0],images=new Map(),calls=[];
 m.hasImage=id=>images.has(id);m.addImage=(id,image,options)=>{images.set(id,image);calls.push({id,image,options});};
 m.resolver(id);assert.ok(images.has(id),id+' 必须在MapLibre报缺图之前注册');
 const image=images.get(id);assert.equal(image.width,40);assert.equal(image.height,40);assert.equal(image.data.length,6400);assert.equal(calls[0].options.pixelRatio,2);
 const alpha=Array.from(image.data).filter((v,i)=>i%4===3&&v>0).length;assert.ok(alpha>100&&alpha<1600,'图形必须可见且不是实心/透明占位');
 for(const other of ['swimming_pool','gate','bicycle_parking']){m.resolver(other);assert.notDeepEqual(Array.from(images.get(other).data),Array.from(image.data),'不能用同一通用图标替换不同语义');}
 const count=calls.length;m.resolver(id);assert.equal(calls.length,count,'不覆盖已存在图片');
 m.resolver('still_unknown_icon');assert.equal(calls.length,count,'未知图片仍交给原生报告');
 h.send({type:'mapStyle',style:'bright'});images.delete(id);m.resolver(id);assert.equal(calls.length,count,'已销毁地图回调不写入');
});
