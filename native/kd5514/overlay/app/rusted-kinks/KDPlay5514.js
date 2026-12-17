// SPDX-License-Identifier: MPL-2.0
// KD 5.5.14 / Pixi 7.2.1. Compact storage for flat portrait layers only.
(() => {
  'use strict';
  if (globalThis.KDPlayStats || (globalThis.KDHybridBootstrapConfig && globalThis.KDHybridBootstrapConfig.upstreamVersion !== '5.5.14')
      || globalThis.PIXI?.VERSION !== '7.2.1') return;
  const r = PIXIapp.renderer;
  if (r.context.webGLVersion !== 2 || typeof r.framebuffer.blit !== 'function') return;
  const render = RenderMCSubmeshes, clear = KDClearContainer;
  function fingerprint(fn) {
    const s = Function.prototype.toString.call(fn);
    let h = 2166136261;
    for (let i=0; i<s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  if (fingerprint(render) !== 3547308286 || fingerprint(clear) !== 2424522057) return;
  const saved = new WeakMap();
  // Living Model rebuilds the vertex grid after KD draws it. A cropped
  // texture must never stretch over that grid's full portrait coordinates.
  const animated=()=>!!globalThis.KDLivingModel?.config?.on;
  const flat=mesh=>mesh?.geometry?.segWidth===2&&mesh.geometry.segHeight===2;
  let wasAnimated=false;
  let scratch, disabled=false,lastCopy=0,releasedAt=-Infinity;
  const stats = {copies:0, hits:0, released:0, restores:0, errors:0, bytes:0, full:0, sourceDisposals:0, sourceBytes:0,trimmed:0};
  globalThis.KDPlayStats = () => ({...stats, disabled, scratch: scratch?.baseTexture?.realWidth * scratch?.baseTexture?.realHeight * 4 || 0});
  // Scratch is never displayed. Release this one large temporary surface
  // between outfit changes, with a cooldown for repeated edits.
  PIXIapp.ticker.add(()=>{
    if(animated()!==wasAnimated){
      wasAnimated=animated();
      const mc=KDCurrentModels.get(KinkyDungeonPlayer);
      if(mc?.Containers.has(KDMAINPORTRAITID)){
        mc.Update.delete(KDMAINPORTRAITID);
        mc.Refresh.add(KDMAINPORTRAITID);
      }
    }
    if(!scratch)return;
    const now=performance.now();
    if(now-lastCopy<10000||now-releasedAt<45000||r.renderTexture.current===scratch||r.gl.isContextLost())return;
    scratch.destroy(true);scratch=undefined;releasedAt=now;
    stats.scratchReleases=(stats.scratchReleases||0)+1;
  });
  function discard(s) {
    const info=saved.get(s.rt);
    if(!info)return;
    const mesh=s.mesh;
    if(mesh && !mesh.destroyed && mesh.texture===info.texture){
      mesh.autoResize=true;
      mesh.texture=s.rt;
      const pos=mesh.geometry.getBuffer('aVertexPosition');
      if(pos.data.length===s.matrix.length)pos.data.set(s.matrix);
      pos.update();
    }
    saved.delete(s.rt);
    if(!info.texture.destroyed)info.texture.destroy(true);
    stats.bytes-=info.bytes;
    stats.full-=info.full;
    stats.released++;
    s.lhash=undefined;
  }
  function bind(s,info) {
    const mesh=s.mesh;
    mesh.autoResize=false;
    mesh.texture=info.texture;
    const pos=mesh.geometry.getBuffer('aVertexPosition');
    pos.data.set(info.quad);
    pos.update();
    info.bound=mesh;
  }
  // A new plane can be displayed while a changed outfit waits for its last
  // assets. Reattach its existing pixels before Pixi samples the empty target.
  const draw=DrawCharacterModels;
  if(fingerprint(draw)===3810710136){
    DrawCharacterModels=function KDPlayDrawCharacterModels(id,mc,x,y,zoom,mods,container){
      const result=draw.apply(this,arguments);
      if(id===KDMAINPORTRAITID && mc.Character===KinkyDungeonPlayer){
        for(const s of container.Submeshes.values()){
          const info=saved.get(s.rt);
          if(info && info.bound!==s.mesh && !info.texture.destroyed && s.matrix?.length===8 && flat(s.mesh) && !animated()
             && s.mesh && !s.mesh.destroyed && s.mesh.texture===s.rt)bind(s,info);
        }
      }
      return result;
    };
  }
  // Pixi's getBounds includes the transparent margins removed by the atlas
  // packer. Simple sprites already expose the transformed, trimmed vertices.
  // Leave a full filter footprint around them and fall back for custom shaders.
  function margin(o){
    let pad=0;
    for(const f of o.filters||[]){
      if(f?.enabled===false)continue;
      switch(f?.constructor){
        case DisplaceFilter:
          pad+=Math.max(Math.abs(f.scale.x),Math.abs(f.scale.y));break;
        case EraseFilter:case HSLFilter:case PIXI.filters.AdjustmentFilter:break;
        default:return NaN;
      }
      pad+=f.padding||0;
    }
    return pad;
  }
  function drawnBounds(root){
    if(root.parent||root.mask)return;
    const outer=margin(root);
    if(!Number.isFinite(outer))return;
    let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
    for(const child of root.children){
      if(!child.visible||!child.renderable||child.worldAlpha<=0)continue;
      if(child.constructor!==PIXI.Sprite||child.mask||child.shader||child.pluginName!=='batch'||
         child.calculateVertices!==PIXI.Sprite.prototype.calculateVertices||!child.texture?.valid)return;
      const pad=outer+margin(child);
      if(!Number.isFinite(pad))return;
      child.calculateVertices();
      const v=child.vertexData;
      if(v?.length!==8)return;
      for(let i=0;i<8;i+=2){
        left=Math.min(left,v[i]-pad);top=Math.min(top,v[i+1]-pad);
        right=Math.max(right,v[i]+pad);bottom=Math.max(bottom,v[i+1]+pad);
      }
    }
    if(right>left&&bottom>top)return {left,top,right,bottom};
  }
  function region(s) {
    const src=s.rt.baseTexture, w=src.realWidth,h=src.realHeight;
    if(w<512 || h<512 || src.multisample>0 || !s.container.children.length) return;
    const b=s.container.getBounds(), scale=src.resolution;
    if(!(b.width>0 && b.height>0))return;
    let pad=12;
    for(const child of [s.container,...s.container.children]){
      if(child.filterArea || (child!==s.container && child.children?.length))return;
      if(child.filters)for(const f of child.filters)pad+=Math.ceil((f.padding||0)*scale);
    }
    const trimmed=drawnBounds(s.container),box=trimmed||b;
    if(trimmed)stats.trimmed++;
    const x=Math.max(0,Math.floor(box.left*scale)-pad);
    const y=Math.max(0,Math.floor(box.top*scale)-pad);
    const right=Math.min(w,Math.ceil(box.right*scale)+pad);
    const bottom=Math.min(h,Math.ceil(box.bottom*scale)+pad);
    if(!(right>x && bottom>y && (right-x)*(bottom-y)<w*h*0.70))return;
    return new PIXI.Rectangle(x,y,right-x,bottom-y);
  }
  function copyLayer(s,rect,info){
    const t=s.rt, src=t.baseTexture;
    lastCopy=performance.now();
    if(!scratch || scratch.width!==t.width || scratch.height!==t.height || scratch.resolution!==t.resolution){
      if(scratch)scratch.destroy(true);
      scratch=PIXI.RenderTexture.create({width:t.width,height:t.height,resolution:t.resolution,scaleMode:src.scaleMode});
    }
    if(scratch.baseTexture.realWidth!==src.realWidth || scratch.baseTexture.realHeight!==src.realHeight)
      throw Error('Unexpected scratch dimensions');
    // Keep the native render area for filters and masks. Copy only the occupied pixels in VRAM.
    r.render(s.container,{clear:true,renderTexture:scratch,blit:true});
    if(info && (info.texture.width!==rect.width || info.texture.height!==rect.height)){
      discard(s);info=null;
    }
    if(!info){
      const texture=PIXI.RenderTexture.create({width:rect.width,height:rect.height,resolution:1,scaleMode:src.scaleMode});
      info={texture,bytes:rect.width*rect.height*4,full:src.realWidth*src.realHeight*4};
      stats.bytes+=info.bytes;stats.full+=info.full;
      saved.set(t,info);
    }
    r.framebuffer.bind(scratch.framebuffer);
    try{
      r.framebuffer.blit(info.texture.framebuffer,rect,new PIXI.Rectangle(0,0,rect.width,rect.height));
    }finally{r.renderTexture.bind(scratch);}
    const dx=t.width/src.realWidth,dy=t.height/src.realHeight;
    const x=rect.left*dx,y=rect.top*dy,x2=rect.right*dx,y2=rect.bottom*dy;
    info.quad=[x,y,x2,y,x,y2,x2,y2];
    bind(s,info);
    // A newly built plane may have been displayed while the outfit was
    // loading. In that case Pixi already allocated its full-size backing.
    // Keep KD's reusable RT and geometry, but release the redundant GPU
    // allocation once the only active plane samples the smaller copy.
    // discard() clears lhash before a switch back to the original target.
    if(src._glTextures?.[r.CONTEXT_UID] && src instanceof PIXI.BaseRenderTexture &&
       r.renderTexture.current!==t && s.mesh.texture===info.texture &&
       KDRTActive.get(s.mesh)===t && !src.destroyed){
      src.dispose();
      stats.sourceDisposals++;
      stats.sourceBytes+=info.full;
    }
    s.lhash=s.hash;
    stats.copies++;
  }
  RenderMCSubmeshes=function KDPlayRenderLayers(mc,c,id){
    const container=mc.Containers.get(id);
    if(!container)return render.apply(this,arguments);
    const enabled=!disabled && id===KDMAINPORTRAITID && mc.Character===KinkyDungeonPlayer
        && !KDSubmeshEditor && !KDToggles.ModelMultisample && r===PIXIapp.renderer
        && !r.gl.isContextLost() && !globalThis.KDPlayDisable && !animated();
    for(const [name,s] of container.Submeshes){
      const info=saved.get(s.rt);
      if(!enabled || disabled || s.matrix?.length!==8 || !flat(s.mesh) || s.mesh.destroyed || s.container?.destroyed
        || KDSubmeshEditorBuffers.has(name) || !(s.mesh instanceof PIXI.SimplePlane)
        || (s.mesh.texture!==s.rt && s.mesh.texture!==info?.texture)){
        if(info)discard(s);
        continue;
      }
      if(info && s.lhash===s.hash && !info.texture.destroyed){
        if(info.bound!==s.mesh)bind(s,info);
        stats.hits++;
        continue;
      }
      try{
        if(!info && s.lhash===s.hash)continue;
        const rect=region(s);
        if(rect)copyLayer(s,rect,info);
        else if(info)discard(s);
      }catch(e){
        discard(s);
        disabled=true;stats.errors++;stats.lastError=String(e);
      }
    }
    return render.apply(this,arguments);
  };
  KDClearContainer=function KDPlayClear(container){
    for(const s of container.Submeshes.values())discard(s);
    return clear.apply(this,arguments);
  };
  r.view.addEventListener('webglcontextrestored',()=>{
    stats.restores++;
    for(const mc of KDCurrentModels.values())for(const [id,container] of mc.Containers){
      for(const s of container.Submeshes.values())if(saved.has(s.rt)){
        s.lhash=undefined;mc.Update.delete(id);mc.Refresh.add(id);
      }
    }
  });
})();
