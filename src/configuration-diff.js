export { ConfigurationDiff };

// Pure presentation diff: validation remains exclusively in the configuration service.
const ConfigurationDiff=(()=>{
 const clone=v=>JSON.parse(JSON.stringify(v));
 const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const display=v=>v===undefined?'（无）':JSON.stringify(v);
 function rows(base,latest,draft,path=''){
  if(equal(base,latest)&&equal(base,draft))return [];
  const values=[base,latest,draft];
  if(values.some(Array.isArray)){
   const arrays=values.map(v=>Array.isArray(v)?v:[]),out=[{path,base,latest,draft,added:arrays[2].filter(v=>!arrays[1].some(x=>equal(x,v))),removed:arrays[1].filter(v=>!arrays[2].some(x=>equal(x,v)))}];
   if(arrays.some(a=>a.some(v=>v&&typeof v==='object'))){
    const keys=[...new Set(arrays.flatMap(a=>a.map((v,i)=>v?.name??String(i))))];
    for(const key of keys)out.push(...rows(...arrays.map(a=>a.find((v,i)=>(v?.name??String(i))===key)),path+'['+key+']'));
   }
   return out;
  }
  if(values.some(v=>v&&typeof v==='object'))return [...new Set(values.flatMap(v=>Object.keys(v||{})))].flatMap(k=>rows(base?.[k],latest?.[k],draft?.[k],path?path+'.'+k:k));
  return [{path,base,latest,draft}];
 }
 return {clone,equal,display,rows};
})();
