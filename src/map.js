import * as ml from './vendor/maplibre-6.9.0/maplibre-gl.mjs';

// Opaque Chromium sandboxes reject top-level module workers. The upstream
// .cjs worker URL path creates a classic Blob worker; its fixed local import
// queues early Actor messages until the unchanged audited ESM is initialized.
const workerModule = new URL('./vendor/maplibre-6.9.0/maplibre-gl-worker.mjs', import.meta.url).href;
const workerBootstrap = `const pending=[];
const hold=e=>{pending.push(e);e.stopImmediatePropagation()};
self.addEventListener('message',hold);
import(${JSON.stringify(workerModule)}).then(()=>{
 self.removeEventListener('message',hold);
 for(const e of pending)self.dispatchEvent(new MessageEvent('message',{data:e.data,ports:e.ports}));
 pending.length=0;
}).catch(e=>{setTimeout(()=>{throw e},0)});`;
const workerURL = URL.createObjectURL(new Blob([workerBootstrap], {type:'text/javascript'}));
ml.setWorkerUrl(workerURL + '#.cjs');
ml.setWorkerCount(1);
window.addEventListener('pagehide',()=>URL.revokeObjectURL(workerURL));

const container=document.querySelector('#map');
const status=document.querySelector('#status');
const retry=document.querySelector('#retry');
// Official homepage 3D uses Liberty's building-3d extrusion layer, not a new service.
const styles=Object.freeze({bright:'bright',liberty:'liberty','3d':'liberty'});
let selectedStyle='liberty';
let map=null, marker=null, latest=null, lastParentPoint=null, camera=null, visible=false, failed=false, timer=null;
function validPoint(latitude,longitude){return typeof latitude==='number'&&typeof longitude==='number'&&Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180;}
function popupText(country,latitude,longitude){const node=document.createElement('div');node.textContent=`${country}\n纬度: ${latitude}\n经度: ${longitude}`;return node;}
function show(text,error=false){status.textContent=text;status.hidden=!text;retry.hidden=!error;}
function dispose(){clearTimeout(timer);if(map){const center=map.getCenter();camera={center:[center.lng,center.lat],zoom:map.getZoom(),bearing:map.getBearing?.()||0,pitch:map.getPitch?.()||0};const old=map;map=null;marker=null;old.remove();}}
function fail(){if(!map)return;failed=true;dispose();show('地图加载失败，请检查网络后重试。',true);}
function place(point){if(!map)return;if(!marker)marker=new ml.Marker({color:'#764ba2'}).setLngLat([point.longitude,point.latitude]).addTo(map);marker.setLngLat([point.longitude,point.latitude]);marker.setPopup(new ml.Popup({closeButton:true}).setDOMContent(popupText(point.country||'',point.latitude,point.longitude)));}
// Patch only the known upstream comparison, before worker style compilation.
// Missing/non-number lengths must remain excluded, never coerced to zero.
function prepareStyle(previous,next){
 const shields=new Set(['highway-shield-non-us','highway-shield-us-interstate','road_shield_us']);
 return {...next,layers:next.layers.map(layer=>{
  if(!shields.has(layer.id)||layer.filter?.[0]!=='all')return layer;
  const filter=layer.filter.map(term=>JSON.stringify(term)==='["<=",["get","ref_length"],6]'?['<=',['number',['get','ref_length'],7],6]:term);
  return {...layer,filter};
 })};
}
// Original local pictograms for known missing POIs, not generic placeholders.
// Existing upstream sprites are preserved; unknown resources still warn.
function missingIcon(id){
 const drawings={
  swimming_pool:{lines:[[3,9,8,6],[8,6,12,9],[12,9,17,10],[3,13,6,14],[6,14,10,13],[10,13,14,14],[14,14,17,13],[3,17,6,18],[6,18,10,17],[10,17,14,18],[14,18,17,17]],disks:[[14,5,1.8]]},
  gate:{lines:[[3,3,3,18],[17,3,17,18],[3,6,17,6],[3,15,17,15],[6,6,6,15],[10,6,10,15],[14,6,14,15]],disks:[[3,3,1],[17,3,1]]},
  bicycle_parking:{lines:[[2,8,2,2],[2,2,5,2],[5,2,6,3],[6,3,6,5],[6,5,2,5],[5,14,8,9],[8,9,11,14],[11,14,5,14],[8,9,14,9],[14,9,11,14],[14,7,16,14],[13,7,16,7],[7,8,9,8]],rings:[[5,14,3],[16,14,3]]},
  ice_rink:{lines:[[8,2,12,2],[12,2,12,9],[12,9,17,11],[17,11,18,14],[18,14,4,14],[4,14,5,11],[5,11,8,9],[8,9,8,2],[9,5,12,5],[9,7,12,7],[7,14,7,17],[14,14,14,17],[3,17,18,17],[18,17,19,15]]},
  sports_centre:{lines:[[3,6,3,14],[3,6,6,6],[3,14,6,14],[6,4,6,16],[6,10,14,10],[14,4,14,16],[14,6,17,6],[14,14,17,14],[17,6,17,14]]},
  bollard:{lines:[[7.5,4,7.5,17],[12.5,4,12.5,17],[6,18,14,18],[7.5,8,12.5,8],[7.5,11,12.5,11]],disks:[[10,4,2.5]]},
  office:{lines:[[4,18,4,3],[4,3,16,3],[16,3,16,18],[3,18,17,18],[8,18,8,14],[8,14,12,14],[12,14,12,18],[7,6,8,6],[12,6,13,6],[7,9,8,9],[12,9,13,9]]}
 };
 if(!Object.hasOwn(drawings,id))return null;
 const shape=drawings[id],width=40,data=new Uint8Array(width*width*4);
 for(let y=0;y<width;y++)for(let x=0;x<width;x++){
  const px=(x+.5)/2,py=(y+.5)/2;
  const line=shape.lines.some(([a,b,c,d])=>{const dx=c-a,dy=d-b,t=Math.max(0,Math.min(1,((px-a)*dx+(py-b)*dy)/(dx*dx+dy*dy)));return Math.hypot(px-a-t*dx,py-b-t*dy)<=.7;});
  const disk=(shape.disks||[]).some(([a,b,r])=>Math.hypot(px-a,py-b)<=r);
  const ring=(shape.rings||[]).some(([a,b,r])=>Math.abs(Math.hypot(px-a,py-b)-r)<=.65);
  if(line||disk||ring)data.set([58,86,110,255],(y*width+x)*4);
 }
 return {width,height:width,data};
}
function start(){
 if(!visible||map||failed||container.clientWidth<=0||container.clientHeight<=0)return;
 show('正在加载地图…');
 try{
  const view=camera||(latest?{center:[latest.longitude,latest.latitude],zoom:13}:{center:[0,20],zoom:2});
  const instance=new ml.Map({container,style:null,...view,pitch:camera?.pitch??(selectedStyle==='3d'?60:0),attributionControl:false,renderWorldCopies:false,fadeDuration:0});
  map=instance;
  instance.addControl(new ml.NavigationControl({showCompass:false}),'top-left');
  instance.on('error',()=>{if(map===instance)fail();});
  instance.on('idle',()=>{if(map!==instance)return;if(instance.loaded()&&instance.isSourceLoaded('openmaptiles')&&instance.areTilesLoaded()){if(selectedStyle==='3d'&&instance.getLayer('building-3d')?.type!=='fill-extrusion'){fail();show('3D 建筑图层不可用，请重试或选择其他风格。',true);return;}clearTimeout(timer);show('');}});
  instance.on('click',e=>{
   if(map!==instance)return;
   const latitude=Number(e.lngLat.lat.toFixed(6)),longitude=Number(e.lngLat.lng.toFixed(6));
   if(!validPoint(latitude,longitude))return;
   latest={latitude,longitude,country:'所选位置'};place(latest);marker.togglePopup();
   window.parent.postMessage({type:'mapPick',latitude,longitude},'*');
  });
  instance.setMissingStyleImageResolver(id=>{
   if(map!==instance||instance.hasImage(id))return;
   const image=missingIcon(id);
   if(image)instance.addImage(id,image,{pixelRatio:2});
  });
  instance.setStyle('https://tiles.openfreemap.org/styles/'+styles[selectedStyle],{transformStyle:prepareStyle});
  if(latest)place(latest);
  timer=setTimeout(()=>{if(map===instance)fail();},20000);
 }catch{failed=true;dispose();show('地图无法启动（需要 WebGL2），请重试。',true);}
}
window.addEventListener('message',event=>{
 if(event.source!==window.parent||!event.data||typeof event.data!=='object'||Array.isArray(event.data))return;
 const data=event.data;
 if(data.type==='mapVisibility'){
  if(typeof data.visible!=='boolean')return;
  visible=data.visible;
  if(!visible){dispose();show(failed?'地图加载失败，请重试。':'',failed);}else start();
  return;
 }
 if(data.type==='mapStyle'){
  if(typeof data.style!=='string'||!Object.hasOwn(styles,data.style)||selectedStyle===data.style)return;
  dispose();selectedStyle=data.style;failed=false;
  camera={...(camera||(latest?{center:[latest.longitude,latest.latitude],zoom:13}:{center:[0,20],zoom:2})),pitch:selectedStyle==='3d'?60:0};
  start();return;
 }
 const point=data.location;
 if(!point||typeof point!=='object'||Array.isArray(point)||!validPoint(point.latitude,point.longitude)||point.country!==undefined&&typeof point.country!=='string')return;
 if(lastParentPoint?.latitude===point.latitude&&lastParentPoint?.longitude===point.longitude&&lastParentPoint?.country===point.country)return;
 lastParentPoint={...point};
 const samePoint=latest?.latitude===point.latitude&&latest?.longitude===point.longitude;
 latest={latitude:point.latitude,longitude:point.longitude,country:(point.country||'').slice(0,256)};
 if(samePoint){place(latest);return;}
 camera={center:[latest.longitude,latest.latitude],zoom:13};
 if(map){map.jumpTo(camera);place(latest);}
});
retry.addEventListener('click',()=>{if(!visible)return;failed=false;start();});
new ResizeObserver(()=>{if(!visible)return;if(map)map.resize();else start();}).observe(container);

window.parent.postMessage({type:'mapReady'},'*');
