// Independent implementation. GeoSpoof 280982c inspired the accuracy bands
// and the separation of the reported uncertainty from the actual point.
export { validPrecision, resolvePoint, precisionClock };

function validPrecision(p) {
  const within=(x,lo,hi)=>Number.isInteger(x)&&x>=lo&&x<=hi;
  return !!p && typeof p==='object' && !Array.isArray(p) &&
    Object.keys(p).length===6 &&
    ['auto','fixed','range'].includes(p.accuracy) &&
    within(p.min,1,10000) && within(p.max,p.min,10000) &&
    ['site','exact','approximate'].includes(p.position) &&
    within(p.radius,50,10000) && ['never','session','hour','day'].includes(p.cadence);
}

// Salt separate draws. Never expose installation/session keys to a page.
function sample(key) {
  let n=0x811c9dc5;
  for (let i=0;i<key.length;i++) n=Math.imul(n^key.charCodeAt(i),0x01000193);
  n=Math.imul(n^(n>>>16),0x7feb352d);
  n=Math.imul(n^(n>>>15),0x846ca68b);
  return ((n^(n>>>16))>>>0)/4294967296;
}
function precisionClock(p,install,session,now) {
  const period=p.position==='approximate'?({hour:3600000,day:86400000})[p.cadence]:0;
  if(!period)return {epoch:p.cadence==='session'?session:'stable',next:0};
  const phase=Math.floor(sample(install+'|phase')*period);
  const index=Math.floor((now-phase)/period);
  return {epoch:p.cadence+index,next:(index+1)*period+phase};
}
function resolvePoint(snapshot,host,nav,latitude,longitude,jitter) {
  const p=snapshot.manualLocationConfig.precision;
  const install=snapshot.installKey;
  let accuracy=50;
  if(p){
    const mobile=nav.userAgentData?.mobile??/Android|Mobile|iPhone|iPad/i.test(nav.userAgent||'');
    const [lo,hi]=p.accuracy==='auto'?(mobile?[5,15]:[35,100]):[p.min,p.accuracy==='fixed'?p.min:p.max];
    const key=[install,'accuracy',Math.round(latitude*10),Math.round(longitude*10)].join('|');
    accuracy=lo+Math.floor(sample(key)*(hi-lo+1));
  }
  if(!p||p.position==='site'){
    const j=jitter(host);
    return {latitude:Math.max(-90,Math.min(90,latitude+j.dLat)),
      longitude:Math.max(-180,Math.min(180,longitude+j.dLng)),accuracy};
  }
  if(p.position==='exact')return {latitude,longitude,accuracy};
  // Uniform disk sampling and a great-circle destination, including polar anchors.
  const key=[install,snapshot.pointEpoch,latitude,longitude,p.radius].join('|');
  const d=Math.sqrt(sample(key+'|distance'))*p.radius/6371000;
  const bearing=sample(key+'|bearing')*Math.PI*2;
  const rad=Math.PI/180, phi=latitude*rad;
  const north=Math.sin(d)*Math.cos(bearing), east=Math.sin(d)*Math.sin(bearing);
  const x=Math.cos(phi)*Math.cos(d)-Math.sin(phi)*north;
  const z=Math.sin(phi)*Math.cos(d)+Math.cos(phi)*north;
  return {latitude:Math.atan2(z,Math.hypot(x,east))/rad,
    longitude:(longitude+Math.atan2(east,x)/rad+540)%360-180,accuracy};
}
