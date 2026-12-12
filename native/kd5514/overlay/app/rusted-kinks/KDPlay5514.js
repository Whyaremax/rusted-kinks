// SPDX-License-Identifier: MPL-2.0
// Optional laptop presets. Change only runtime values. No saved preference writes.
(() => {
  'use strict';
  const mode=document.currentScript?.dataset?.mode || globalThis.KDLabPower;
  if (!['laptop','battery'].includes(mode) || globalThis.KDPlayPower ||
      globalThis.PIXI?.VERSION!=='7.2.1' || typeof PIXIapp==='undefined')return;
  const low=mode==='battery', app=PIXIapp;
  const active=low?30:60, idle=low?15:30;
  function resolutionLimit(){
    KDModelResolutionListIndex=KDResolutionListIndex=1;
    KDModelResolution=KDResolution=resolution=1;
    PIXI.settings.FILTER_RESOLUTION=1;
    if(app.renderer.resolution!==1||app.view.width!==PIXIWidth){
      app.renderer.resolution=1;
      app.renderer.resize(PIXIWidth,PIXIHeight);
    }
  }
  resolutionLimit();
  if(document.readyState!=='complete')window.addEventListener('load',resolutionLimit,{once:true});
  // Use only the game's built-in lower-resolution model atlas names. The map,
  // text and ZIP-provided art are left at their own native asset resolutions.
  const atlas=KDGetModelAtlasURL;
  const originalFolders=new Set(Object.keys(KDModelAtlases));
  KDGetModelAtlasURL=function KDPlayAtlas(folder,mobile){
    return atlas(folder,mobile===undefined && originalFolders.has(folder)?true:mobile);
  };
  if(app.ticker===PIXI.Ticker.shared)return;
  const shared=PIXI.Ticker.shared;
  const existing=shared.maxFPS, display=app.ticker.maxFPS;
  let until=performance.now()+1300, lastTick=-1,screen='',limit=0, resting=false;
  function wake(){
    until=performance.now()+1300;
    if(resting){
      if(Math.abs(shared.maxFPS-30)<0.01)shared.maxFPS=existing;
      resting=false;
    }
  }
  for(const e of ['keydown','pointerdown','pointermove','wheel','touchstart','focus','visibilitychange'])
    window.addEventListener(e,wake,{passive:true,capture:true});
  function pace(){
    if(lastTick!==KinkyDungeonCurrentTick||screen!==KinkyDungeonDrawState){
      lastTick=KinkyDungeonCurrentTick;screen=KinkyDungeonDrawState;wake();
    }
    const interacting=performance.now()<until;
    const rate=document.hidden?10:!document.hasFocus()?Math.min(idle,15):interacting?active:idle;
    if(limit!==rate){
      limit=rate;
      app.ticker.maxFPS=display>0?Math.min(rate,display):rate;
    }
    if(low && !resting && !interacting && (!existing || existing>30) && shared.maxFPS===existing){
      shared.maxFPS=30;
      resting=true;
    }
  }
  PIXI.Ticker.shared.add(pace);
  globalThis.KDPlayPower={mode,active,idle,get limit(){return limit;}};
})();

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
  let scratch, disabled=false;
  const stats = {copies:0, hits:0, released:0, restores:0, errors:0, bytes:0, full:0};
  globalThis.KDPlayStats = () => ({...stats, disabled, scratch: scratch?.baseTexture?.realWidth * scratch?.baseTexture?.realHeight * 4 || 0});
  function discard(s) {
    const info=saved.get(s.rt);
    if(!info)return;
    const mesh=s.mesh;
    if(mesh && !mesh.destroyed && mesh.texture===info.texture){
      mesh.autoResize=true;
      mesh.texture=s.rt;
      const pos=mesh.geometry.getBuffer('aVertexPosition');
      pos.data.set(s.matrix);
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
          if(info && info.bound!==s.mesh && !info.texture.destroyed && s.matrix?.length===8
             && s.mesh && !s.mesh.destroyed && s.mesh.texture===s.rt)bind(s,info);
        }
      }
      return result;
    };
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
    const x=Math.max(0,Math.floor(b.left*scale)-pad);
    const y=Math.max(0,Math.floor(b.top*scale)-pad);
    const right=Math.min(w,Math.ceil(b.right*scale)+pad);
    const bottom=Math.min(h,Math.ceil(b.bottom*scale)+pad);
    if(!(right>x && bottom>y && (right-x)*(bottom-y)<w*h*0.70))return;
    return new PIXI.Rectangle(x,y,right-x,bottom-y);
  }
  function copyLayer(s,rect,info){
    const t=s.rt, src=t.baseTexture;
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
    s.lhash=s.hash;
    stats.copies++;
  }
  RenderMCSubmeshes=function KDPlayRenderLayers(mc,c,id){
    const container=mc.Containers.get(id);
    if(!container)return render.apply(this,arguments);
    const enabled=!disabled && id===KDMAINPORTRAITID && mc.Character===KinkyDungeonPlayer
        && !KDSubmeshEditor && !KDToggles.ModelMultisample && r===PIXIapp.renderer
        && !r.gl.isContextLost() && !globalThis.KDPlayDisable;
    for(const [name,s] of container.Submeshes){
      const info=saved.get(s.rt);
      if(!enabled || disabled || s.matrix?.length!==8 || !s.mesh || s.mesh.destroyed || s.container?.destroyed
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
