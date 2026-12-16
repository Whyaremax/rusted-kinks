// SPDX-License-Identifier: MPL-2.0
// KD 5.5.14: MaidGag's decorations must follow the panel without
// overriding it. Keep their draw priorities and other items' overrides.
(()=>{
 if(typeof ModelDefs==='undefined')return;
 const layers=ModelDefs.MaidGag?.Layers;
 const panel=layers?.FrillyPanel;
 if(panel?.Layer!=='GagFlat'||!panel.HideWhenOverridden)return;
 for(const name of ['FrillyStraps','FrillyHardware','FrillyHighlights']){
  const layer=layers[name];
  if(layer?.TieToLayer===panel.Name&&layer.Layer===panel.Layer&&layer.Pri>panel.Pri&&layer.NoOverride==null)
   layer.NoOverride=true;
 }
})();

// Change Outfit can run after KD has culled the player on an idle menu.
// Recreate only the model record DrawCharacter would build. Let KDUpdateChar
// populate poses and models normally, without restoring or saving an outfit.
(()=>{
 'use strict';
 if(typeof KDUpdateChar!=='function'||typeof ModelContainer!=='function')return;
 const update=KDUpdateChar;
 KDUpdateChar=function(C){
  if(C&&!KDCurrentModels.has(C)){
   KDCurrentModels.set(C,new ModelContainer(C,new Map(),new Map(),new Map(),KDGeneratePoseArray()));
  }
  return update.apply(this,arguments);
 };
})();

// KD 5.5.14. Reuse a finished NPC sprite while identical clothing and pose
// data are being supplied to the stock model renderer, even between turns.
(()=>{
 'use strict';
 if(globalThis.KDModelReuseStats||typeof UpdateModels!=='function'||typeof DrawCharacterModels!=='function')return;
 function fingerprint(fn){
  const s=Function.prototype.toString.call(fn).replace(/\r/g,'');
  let h=2166136261;
  for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);
  return h>>>0;
 }
 const update=UpdateModels,draw=DrawCharacterModels;
 // The second draw implementation wraps only the player's portrait in KDPlay.
 if(fingerprint(update)!==2220308791||![3810710136,2143224310].includes(fingerprint(draw)))return;
 const fresh=new WeakMap(),saved=new WeakMap();
 const stats={hits:0,misses:0,invalidations:0,maskTouches:0,filtersKept:0};
 globalThis.KDModelReuseStats=()=>({...stats});
 // Sprite textures live at sprite.texture.baseTexture. KD's periodic
 // purge tests sprite.baseTexture and parent.parent, both normally absent
 // on independent model layers. Destroying an attached filter leaves an
 // incomplete ping-pong pass the next time Pixi renders that layer.
 if(typeof KDPurgeFilterSprites==='function'&&fingerprint(KDPurgeFilterSprites)===3990430576){
  const purge=KDPurgeFilterSprites;
  KDPurgeFilterSprites=function RKPurgeFilterSprites(){
   if(!kdFilterSprites.size||KDForceAllCull||globalThis.KDModelReuseOff)return purge.apply(this,arguments);
   const active=new Set(),keep=[];
   // KDCullModelContainers has already cleared ContainersDrawn at this point.
   for(const mc of KDCurrentModels.values())for(const c of mc.Containers.values()){
    if(!c?.Mesh?.visible||!c.Mesh.parent)continue;
    active.add(c.Container);
    for(const layer of c.Submeshes.values())active.add(layer.container);
   }
   for(const [s,list] of kdFilterSprites){
    if(!s?.parent||!active.has(s.parent)||s.destroyed||!s.texture?.valid||s.texture.baseTexture?.destroyed||
       typeof s.path!=='string'||!s.path.startsWith('DisplacementMaps/')||
       !list.some(x=>x.filter?.maskSprite===s&&x.filter.uniformGroup?.uniforms))continue;
    keep.push([s,list]);kdFilterSprites.delete(s);stats.filtersKept++;
   }
   try{return purge.apply(this,arguments)}
   finally{for(const [s,list] of keep)kdFilterSprites.set(s,list)}
  };
 }
 // KD records the last lookup on creation but can reuse an attached mask
 // for many more frames. Keep the texture and its render target alive
 // together while the owning model is still being drawn this frame.
 if(typeof KDCullRTList==='function'&&fingerprint(KDCullRTList)===4270897333){
  const cull=KDCullRTList;
  let next=0;
  KDCullRTList=function RKCullRTList(list){
   if(list===kdRTcache&&list.size&&!KDForceAllCull&&!globalThis.KDModelReuseOff){
    const now=CommonTime();
    if(now>=next){
     next=now+300;
     for(const mc of KDCurrentModels.values())for(const c of mc.ContainersDrawn.values()){
      if(!c?.Mesh?.visible||!c.Mesh.parent||!c.SpriteList)continue;
      for(const [id,s] of c.SpriteList){
       if(!s?.parent||s.destroyed||!s.texture?.valid||!s.texture.baseTexture?.framebuffer||
          typeof s.path!=='string'||!s.path.startsWith('DisplacementMaps/'))continue;
       const key=s.path+id;
       if(kdTexcache.get(key)!==s.texture||list.get(key)?.baseTexture!==s.texture.baseTexture)continue;
       kdTexlastLookup.set(key,now);kdRTlastLookup.set(key,now);stats.maskTouches++;
      }
     }
    }
   }
   return cull.apply(this,arguments);
  };
 }
 UpdateModels=function RKUpdateModels(c){
  const mc=c&&KDCurrentModels.get(c);
  if(!mc||c===KinkyDungeonPlayer)return update.apply(this,arguments);
  fresh.delete(mc);
  // KD's normal update unconditionally clears every finished mesh. Only
  // consider a single sprite that was valid immediately before this call.
  const id=mc.Containers.size===1&&mc.Update.size===1?mc.Update.values().next().value:null;
  const eligible=typeof id==='string'&&id.startsWith('spr_')&&!mc.Refresh.has(id)&&
   mc.ForceUpdate.has(id)&&!KDRefreshCharacter.get(c)&&!KinkyDungeonCheckClothesLoss;
  const result=update.apply(this,arguments);
  if(eligible)fresh.set(mc,{id,models:mc.Models});
  return result;
 };
 function intact(info,c){
  if(c.Mesh!==info.mesh||c.Mesh.destroyed||!c.Mesh.parent||c.SpriteList.size!==info.sprites.length||
     c.Submeshes.size!==info.layers.length||c.Container.destroyed)return false;
  for(const [name,s,texture,parent] of info.sprites){
   if(!s||c.SpriteList.get(name)!==s||s.destroyed||!s.visible||s.texture!==texture||
      !texture?.valid||texture.baseTexture?.destroyed||!parent||s.parent!==parent)return false;
  }
  for(const [name,s,mesh,target,hash] of info.layers){
   if(c.Submeshes.get(name)!==s||s.mesh!==mesh||mesh?.destroyed||s.rt!==target||
     s.hash!==hash||s.lhash!==hash||!target?.valid)return false;
  }
  return true;
 }
 function key(mc,zoom,mods,flip,end){
  // Full values also catch in-place changes from mods. Never reuse merely
  // because a model name, object identity or a short hash matches.
  return JSON.stringify([zoom,flip,mods,end,mc.Poses,mc.TempPoses,mc.XRayFilters,
   KDModelResolution,KDResolution,KDToggles.ModelMultisample,[...mc.Models]]);
 }
 DrawCharacterModels=function RKDrawCharacterModels(id,mc,x,y,zoom,mods,c,refresh,flip,end){
  if(typeof id!=='string'||!id.startsWith('spr_')||mc.Character===KinkyDungeonPlayer)
   return draw.apply(this,arguments);
  const ready=fresh.get(mc);fresh.delete(mc);
  const info=saved.get(c);
  if(!ready||ready.id!==id||ready.models!==mc.Models||!c||refresh||c.loadTimeIndex||
     mc.Refresh.has(id)||!mc.ForceUpdate.has(id)||KDSubmeshEditor||globalThis.KDModelReuseOff||
     KinkyDungeonState!=='Game'||KinkyDungeonDrawState!=='Game'){
   if(info){saved.delete(c);stats.invalidations++}
   return draw.apply(this,arguments);
  }
  const now=performance.now();
  let signature;
  try{signature=key(mc,zoom,mods,flip,end)}catch{saved.delete(c);return draw.apply(this,arguments)}
  if(info&&info.id===id&&info.tick===KinkyDungeonCurrentTick&&now-info.time<250&&
     signature===info.signature&&intact(info,c)){
   // Keep KD's culling, mesh movement, mod wrappers and animation passes.
   c.Mesh.x=x;c.Mesh.y=y;
   for(const [name] of info.sprites)c.SpritesDrawn.set(name,true);
   stats.hits++;
   return '';
  }
  stats.misses++;
  saved.delete(c);
  const result=draw.apply(this,arguments);
  if(result===''&&c.SpriteList.size&&c.SpritesDrawn.size===c.SpriteList.size){
   const sprites=Array.from(c.SpriteList,([name,s])=>[name,s,s?.texture,s?.parent]);
   const layers=Array.from(c.Submeshes,([name,s])=>[name,s,s.mesh,s.rt,s.hash]);
   const next={id,signature,tick:KinkyDungeonCurrentTick,time:now,mesh:c.Mesh,sprites,layers};
   if(intact(next,c))saved.set(c,next);
  }
  return result;
 };
})();
