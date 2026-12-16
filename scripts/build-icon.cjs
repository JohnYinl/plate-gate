// PlateGate. Render the unfolded doorway directly at each toolbar scale.
'use strict';
const fs=require('node:fs'),path=require('node:path'),{deflateSync,crc32}=require('node:zlib');
const u=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
const chunk=(name,b)=>{const data=Buffer.concat([Buffer.from(name),b]);return Buffer.concat([u(b.length),data,u(crc32(data))])};
const mix=(a,b,k)=>a.map((v,i)=>v+(b[i]-v)*Math.min(1,Math.max(0,k)));
function pixel(x,y,small){
 const dx=Math.max(0,Math.abs(x-50)-24),dy=Math.max(0,Math.abs(y-50)-24);
 if(dx*dx+dy*dy>25*25)return null;
 const sky=mix([44,60,171],[8,14,57],(y+x*.34)/105);
 let color=mix(sky,[61,144,254],.62*Math.exp(-(((x-46)/30)**2+((y-83)/16)**2)));
 const u=small?43:44,v=small?57:56;
 if(x>=17&&x<u&&y>=32-(x-17)*.56&&y<85-(x-17)*.56){
  color=mix([201,255,255],[30,211,215],(y-15)/63);
  if(!small&&x>41)color=[241,255,255];
 }else if(x>=v&&x<83&&y>=16+(x-v)*.56&&y<69+(x-v)*.56){
  color=mix([247,250,255],[134,155,255],(y-14)/70);
  if(!small&&x<59)color=[255,255,255];
 }else if(y>=66+Math.abs(x-50)*.58&&y<78+Math.abs(x-50)*.58&&Math.abs(x-50)<21){
  color=mix([255,255,255],[116,200,255],(y-66)/20);
 }
 if(!small&&Math.abs(x-50)**.68+Math.abs(y-48)**.68<4.75)color=[255,251,202];
 return color;
}
function png(n){
 const rows=Buffer.alloc((n*4+1)*n),samples=16;
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const rgb=[0,0,0];let a=0;
  for(let y=0;y<samples;y++)for(let x=0;x<samples;x++){
   const c=pixel((i+(x+.5)/samples)*100/n,(j+(y+.5)/samples)*100/n,n<=24);
   if(c){a++;for(let k=0;k<3;k++)rgb[k]+=c[k]}
  }
  const pos=j*(n*4+1)+1+i*4;
  if(a)rows.set([...rgb.map(v=>Math.round(v/a)),Math.round(255*a/samples**2)],pos);
 }
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.concat([u(n),u(n),Buffer.from([8,6,0,0,0])])),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
for(const n of [16,24,32,48,128])fs.writeFileSync(path.join(__dirname,'../src',n===128?'icon.png':'icon-'+n+'.png'),png(n));
