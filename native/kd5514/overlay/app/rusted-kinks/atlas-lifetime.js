// SPDX-License-Identifier: MIT
// KD 5.5.14 counts every sprite draw as a hit, but ages a folder only once
// per 10 seconds. Limit the credit carried into KD's existing eviction pass.
(()=>{
 'use strict';
 const g=globalThis;
 const expected={
  KDCullPreloadedAssets:[2385378132],KDHitModelFolderAtlas:[1312920763],
  // Desktop uses KD's original resolver. Laptop and Battery use power.js.
  KDGetModelAtlasURL:[4029689785,1440256627],KDGetModelAtlasID:[3282790234],KDTex:[3858291273]
 };
 const checked=[];
 for(const [name,hashes] of Object.entries(expected)){
  const fn=g[name];
  if(typeof fn!=='function')return;
  const src=Function.prototype.toString.call(fn).replace(/\r/g,'');
  let h=2166136261;
  for(let i=0;i<src.length;i++)h=Math.imul(h^src.charCodeAt(i),16777619);
  if(!hashes.includes(h>>>0))return;
  checked.push([name,name==='KDCullPreloadedAssets'?RKAtlasCull:fn]);
 }
 const original=g.KDCullPreloadedAssets;
 const stats={passes:0,capped:0,loading:0,attached:0,skipped:0};
 g.RKAtlasStats=()=>({...stats});

 // Reused portraits can retain sprites even on frames without a KDDraw call.
 // Inspect attached sources only when a folder is about to expire. Never
 // retain scene objects or textures between culls.
 function attachedBases(){
  const bases=new Set();
  function visit(s){
   if(s?.parent&&!s.destroyed&&s.texture?.baseTexture)bases.add(s.texture.baseTexture);
  }
  for(const s of kdpixisprites.values())visit(s);
  for(const s of kdFilterSprites.keys())visit(s);
  for(const mc of KDCurrentModels.values()){
   for(const c of mc.Containers.values()){
    if(c.SpriteList)for(const s of c.SpriteList.values())visit(s);
   }
  }
  return bases;
 }
 function held(url,frames,bases){
  const cache=g.PIXI?.Assets?.cache;
  const sheet=cache?.has?.(url)&&cache.get(url);
  if(sheet&&(bases.has(sheet.baseTexture)||sheet.linkedSheets?.some(s=>bases.has(s.baseTexture))))return true;
  return frames.some(name=>bases.has(kdpixitex.get(name)?.baseTexture));
 }
 function prepare(){
  if(preloaded||KDModelAtlasCacheInterval!==10000||KDModelAtlasCachePercent!==0.1||
     checked.some(([name,fn])=>g[name]!==fn)){
   stats.skipped++;
   return;
  }
  const pending=new Set();
  for(const image of Object.keys(KDAssetsLoading)){
   if(KDAssetsLoading[image])pending.add(KDImageAtlasCache[image]);
  }
  let attached;
  stats.passes++;
  for(const key of Object.keys(KDModelAtlasHits)){
   const hits=KDModelAtlasHits[key],url=KDModelAtlases[key];
   if(!(hits>0)||!Number.isFinite(hits)||KDModAtlasFolderWhitelist[key]||KDModFiles[url]||
      (url!=='TextureAtlas/models/models_'+key+'_0000.json'&&
       url!=='TextureAtlas/mobile/models_mobile_'+key+'_0000.json'))continue;
   if(KDAtlasesLoading[key]||pending.has(key)){
    // The stock cull otherwise can unload an unfinished request and allow
    // a second copy to start before the first promise resolves.
    KDModelAtlasHits[key]=4;
    stats.loading++;
    continue;
   }
   const frames=KDModelTexturesToRemove[key];
   if(!Array.isArray(frames))continue;
   if(hits>4){
    // The stock 0.9*h - 0.4 rule reaches eviction in at most eight
    // scheduled passes without activity. Live model/layer touches still
    // run in the original function, including its normal prefetch logic.
    KDModelAtlasHits[key]=4;
    stats.capped++;
   }else if(hits<=0.1&&held(url,frames,attached??=attachedBases())){
    KDModelAtlasHits[key]=4;
    stats.attached++;
   }
  }
 }
 function RKAtlasCull(){
  if(CommonTime()<=KDModelAtlasCacheInterval+KDLastPreloadCullTime)return;
  try{prepare()}catch{stats.skipped++}
  return original.apply(this,arguments);
 }
 g.KDCullPreloadedAssets=RKAtlasCull;
})();
