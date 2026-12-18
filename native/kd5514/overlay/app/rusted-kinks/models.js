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

// Called only from the fingerprint-checked DrawCharacter edit. Keep KD's
// pose, priority, stack, override and tie calculations as the sole ordering
// rules. Its additive submesh hash omits zIndex and is insensitive to order.
(()=>{
 'use strict';
 if(globalThis.RKModelFrames||typeof DrawCharacter!=='function')return;
 const frames=new WeakMap(),keys=new WeakMap(),pending=new WeakMap();
 const stats={held:0,cold:0,invalidated:0};
 const identities=new WeakMap();
 let next=1;
 function identity(o){
  if(!o)return 0;
  if(!identities.has(o))identities.set(o,next++);
  return identities.get(o);
 }
 function texture(out,t){
  const f=t?.frame,b=t?.baseTexture;
  out.push(identity(t),t?.valid,b?.revision??b?.dirtyId,f?.x,f?.y,f?.width,f?.height,t?.rotate);
 }
 function filters(out,list){
  for(const f of list||[]){
   if(!f||f.enabled===false)continue;
   const m=f.maskSprite;
   if(m){
    out.push(f.constructor.name,m.path,m.x,m.y,m.rotation,m.scale.x,m.scale.y,
     m.anchor.x,m.anchor.y,f.scale?.x,f.scale?.y);
    texture(out,m.texture);
   }
   else out.push(identity(f),f.alpha,f.red,f.green,f.blue,f.brightness,f.contrast,f.gamma,f.saturation,f.uniforms?.uHue);
  }
 }
 function same(a,b){
  if(!a||a.length!==b.length)return false;
  // Missing optional sprites can have a NaN normalized anchor at width 0.
  for(let i=0;i<b.length;i++)if(!Object.is(a[i],b[i]))return false;
  return true;
 }
 function check(c,result,created){
  pending.delete(c);
  if(result==='Load')return result;
  // A loose mod image can be asynchronous even after KD's atlas queue
  // has emptied. A failed or absent optional frame must not stall a pose.
  for(const id of c.SpritesDrawn.keys()){
   const t=c.SpriteList.get(id)?.texture;
   if(t?.rkLoading||t&&!t.valid&&t.baseTexture?.resource?.source?.complete===false)return 'Load';
  }
  if(result==='Mod'&&!created)return result;
  const groups=new Map(),changes=[];
  for(const [name,cc] of c.SpriteGroups){
   const s=c.Submeshes.get(name);
   if(!s||s.container!==cc)continue;
   const values=[cc.x,cc.y,cc.pivot.x,cc.pivot.y,cc.rotation,cc.scale.x,cc.scale.y];
   filters(values,cc.filters);
   groups.set(cc,values);changes.push([s,values]);
  }
  // SpritesDrawn preserves KD's submission order, including equal priorities.
  // The children array may already have been sorted on a previous frame.
  for(const id of c.SpritesDrawn.keys()){
   const p=c.SpriteList.get(id),v=groups.get(p?.parent);
   if(!v||p.renderable===false)continue;
   v.push(id,p.zIndex,p.visible,p.x,p.y,p.rotation,p.scale.x,p.scale.y,p.anchor.x,p.anchor.y,
    p.alpha,p.tint,p.blendMode);
   texture(v,p.texture);
   filters(v,p.filters);
  }
  for(const [s,v] of changes){
   if(s.hash!==s.lhash||!same(keys.get(s.rt),v)){
    if(s.hash===s.lhash)stats.invalidated++;
    s.lhash=undefined;
    result='Mod';
   }
  }
  if(created)pending.set(c,changes);
  return result;
 }
 function commit(c){
  for(const [s,v] of pending.get(c)||[])if(s.lhash===s.hash)keys.set(s.rt,v);
  pending.delete(c);
  // Keep references to the already displayed pixels only. KD reuses the
  // same root mesh and render targets on refresh, even in cropped Pixi mode.
  const planes=[];
  for(const [name,cc] of c.SpriteGroups){
   const s=c.Submeshes.get(name),p=s?.mesh;
   if(s?.container!==cc||!p?.geometry||p.parent!==c.Mesh||!p.visible)continue;
   const g=p.geometry,vertices=g.getBuffer('aVertexPosition').data;
   planes.push({p,texture:p.texture,z:p.zIndex,vertices,
    cols:g.segWidth||p.n||Math.sqrt(vertices.length/2),rows:g.segHeight||p.m||Math.sqrt(vertices.length/2)});
  }
  frames.set(c.Mesh,{planes,flip:c.Mesh.scale.x});
 }
 function hold(c,actor){
  const root=c.Mesh,last=frames.get(root);
  if(!last){
   // Do not expose pooled pixels from a different character. Leave an
   // unknown NPC's map marker in place until its first completed draw.
   if(actor!==KinkyDungeonPlayer)return false;
   root.visible=false;stats.cold++;return true;
  }
  for(const s of c.Submeshes.values())if(s.mesh?.parent===root)s.mesh.visible=false;
  for(const item of last.planes){
   if(!item.texture?.valid)continue;
   let p=item.p;
   if(p.destroyed||p.parent!==root||p.texture!==item.texture){
    p=new PIXI.SimplePlane(item.texture,item.cols,item.rows);
    const buffer=p.geometry.getBuffer('aVertexPosition');
    if(buffer.data.length===item.vertices.length){
     buffer.data.set(item.vertices);buffer.update();
    }
    p.zIndex=item.z;
    root.addChild(p);
    item.p=p;
   }
   p.visible=true;
  }
  root.visible=true;root.scale.x=last.flip;stats.held++;
  return true;
 }
 globalThis.RKModelFrames={check,commit,hold};
 globalThis.RKLayerStats=()=>({...stats});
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
 // Stock, then the two KDPlay portrait wrappers (including the animated mesh guard).
 if(fingerprint(update)!==2220308791||![3810710136,2143224310,40368549].includes(fingerprint(draw)))return;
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
