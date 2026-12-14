// SPDX-License-Identifier: MPL-2.0
const RKArchives=(()=>{
 const api=globalThis.rustedGraphics;
 if(!api?.catalog)return null;
 let prefix,reads=0,bytes=0;
 const originalFactory=URL.createObjectURL,originalRevoke=URL.revokeObjectURL;
 let originalURL;
 const images=new Map(),inflight=new Map();
 api.onImage(async url=>{
  const entry=images.get(url);
  if(!entry)return null;
  if(!inflight.has(url)){
   reads++;
   const task=entry.getData(new zip.Uint8ArrayWriter()).then(data=>{
    bytes+=data.length;return data;
   }).finally(()=>inflight.delete(url));
   inflight.set(url,task);
  }
  return inflight.get(url);
 });
 async function prepare(){
  // Chromium assembles a real Blob incrementally. Keep only one chunk
  // crossing the isolated preload at a time. KD still receives normal Files.
  const list=await api.catalog(),result=[];
  for(let i=0;i<list.files.length;i++){
   const size=list.sizes[i],step=list.chunk;
   if(!Number.isSafeInteger(size)||size<0||!Number.isSafeInteger(step)||step<1)throw Error('Bad archive metadata');
   const pieces=[];
   for(let offset=0;offset<size;offset+=step){
    const bytes=await api.archive(i,offset);
    if(bytes.byteLength!==Math.min(step,size-offset))throw Error('Incomplete archive');
    pieces.push(new Blob([bytes]));
   }
   result.push({base:list.files[i],file:pieces.length===1?pieces[0]:new Blob(pieces)});
  }
  prefix=list.prefix;
  return result;
 }
 let warm;
 try{
  if(JSON.parse(localStorage.getItem('KDToggles')||'{}').AutoLoadMods&&!localStorage.getItem('KDLastModLoaded')){
   warm=prepare();
   warm.catch(()=>{});
  }
 }catch{}
 const directories=new WeakMap();
 return {
  directory(file,open){
   if(!directories.has(file))directories.set(file,open().catch(e=>{directories.delete(file);throw e}));
   return directories.get(file);
  },
  async files(legacy){
   try{
    originalURL=model.getURL;
    const task=warm||prepare();
    warm=null;
    return await task;
   }catch(e){console.warn('Using standard mod loader',e);return legacy.getMods()}
  },
  defer(entry){
   if(!prefix||!entry||entry.encrypted||entry.directory||!(/\.png$/i.test(entry.filename))||entry.filename.startsWith('.')||
      globalThis.KDHybridSourcePatchControl?.disableModAssetUrlSharing||model.getURL!==originalURL||
      URL.createObjectURL!==originalFactory||URL.revokeObjectURL!==originalRevoke)return null;
   const url=prefix+images.size+'.png';
   images.set(url,entry);
   return url;
  },
  stats:()=>({indexed:images.size,reads,bytes,pending:inflight.size})
 };
})();
