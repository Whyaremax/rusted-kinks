// SPDX-License-Identifier: MPL-2.0
// KD 5.5.14. Retain the WebGL canvas between turns. Only change the defaults
// during startup, before the game's Pixi application creates its context.
(() => {
  'use strict';
  if (globalThis.PIXI?.VERSION!=='7.2.1' || globalThis.KDDirtyStats) return;
  const options=PIXI.settings.RENDER_OPTIONS, previous=options.preserveDrawingBuffer;
  options.preserveDrawingBuffer=true;
  document.addEventListener('DOMContentLoaded',()=>{
    options.preserveDrawingBuffer=previous;
    if(typeof PIXIapp!=='undefined') install(PIXIapp);
  },{once:true});
  function install(app){
    const r=app.renderer,gl=r.gl,stage=app.stage;
    const stats={full:0,partial:0,unchanged:0,area:0,rects:0,copies:0,errors:0,checks:0,diff:0,max:0,warmersSkipped:0,reasons:{}};
    globalThis.KDDirtyStats=()=>({...stats});
    if(r.context.webGLVersion!==2 || !gl.getContextAttributes()?.preserveDrawingBuffer||gl.getContextAttributes().alpha||
       stage.render!==PIXI.Container.prototype.render||typeof KinkyDungeonAdvanceTime==='undefined'){
      stats.unsupported=true;return;
    }
    const system=r.objectRenderer, render=system.render, native=stage.render;
    // Pixi 7.2.1 starts a new CONTEXT_UID on recovery, but retains the old
    // managed texture list. Retire only handles from this lost GL context.
    r.view.addEventListener('webglcontextlost',()=>{
      const manager=r.texture,uid=r.CONTEXT_UID,list=manager?.managedTextures;
      if(!gl.isContextLost()||!Array.isArray(list)||manager.CONTEXT_UID!==uid)return;
      let keep=0;
      for(const b of list){
        if(!b?._glTextures?.[uid]){list[keep++]=b;continue}
        b.off('dispose',manager.destroyTexture,manager);
        delete b._glTextures[uid];
      }
      stats.retiredHandles=(stats.retiredHandles||0)+list.length-keep;
      list.length=keep;
    });
    r.view.addEventListener('webglcontextrestored',()=>{
      // Pixi restores immediately. KD's delayed second attempt at 2s
      // would generate INVALID_OPERATION on the healthy context.
      const ext=gl.getExtension('WEBGL_lose_context');
      if(!ext||!Object.isExtensible(ext)||Object.hasOwn(ext,'restoreContext'))return;
      const restore=ext.restoreContext;
      function retry(){
        if(gl.isContextLost())return restore.call(ext);
        stats.duplicateRestores=(stats.duplicateRestores||0)+1;
      }
      try{Object.defineProperty(ext,'restoreContext',{configurable:true,writable:true,value:retry})}catch{return}
      setTimeout(()=>{if(ext.restoreContext===retry)delete ext.restoreContext},2500);
    });
    const records=new WeakMap(), list=[], boxes=[], old=[];
    let W,H,scale,turn,screen,map,cache,back,valid=false,ready=false;
    let n=0,seq=0,cut=0,frame=0,reason='',stop=false,pending=false;
    // A bounded, deferred WebGL 2 reduction. Each 16x16 source tile has a
    // two-texel guard for filtering and subpixel coverage. No color artwork
    // is copied to the CPU. The GPU writes just two flags and a validity mark.
    function portraitVisibility(){
      const S=16;
      const count={offscreen:0,summaries:0,bytes:0,plans:0,batches:0,skipped:0,outside:0,errors:0};
      globalThis.KDVisibilityStats=()=>({...count});
      let task,quad,target,buffer,waiting=false,disabled=false,revision=-1,plan=[],saved=new WeakMap();
      const queue=[],known=new WeakMap(),active=new Map();
      function clean(){
        if(task?.sync)gl.deleteSync(task.sync);
        if(buffer)gl.deleteBuffer(buffer);
        if(target)target.destroy(true);
        if(quad){quad.shader.destroy();quad.destroy();}
        task=quad=target=buffer=null;queue.length=0;plan=[];active.clear();revision=-1;
        saved=new WeakMap();
      }
      function fail(e){
        disabled=true;count.errors++;count.message=String(e.stack||e).slice(0,600);
        clean();
      }
      r.view.addEventListener('webglcontextlost',clean);
      function create(){
        const geometry=new PIXI.Geometry().addAttribute('aVertexPosition',
          new Float32Array([-1,-1,1,-1,1,1,-1,1]),2).addIndex([0,1,2,0,2,3]);
        const shader=PIXI.Shader.from(`#version 300 es
          precision highp float;
          in vec2 aVertexPosition;
          void main(){gl_Position=vec4(aVertexPosition,0.,1.);}`,`#version 300 es
          precision highp float;
          precision highp int;
          uniform highp sampler2D uSource;
          out vec4 result;
          void main(){
            ivec2 offset=ivec2(gl_FragCoord.xy)*16;
            ivec2 size=textureSize(uSource,0);
            float lo=1.,hi=0.;
            for(int y=-2;y<18;y++)for(int x=-2;x<18;x++){
              ivec2 p=offset+ivec2(x,y);
              vec4 t=texelFetch(uSource,clamp(p,ivec2(0),size-1),0);
              lo=min(lo,t.a);
              hi=max(hi,max(max(t.r,t.g),max(t.b,t.a)));
            }
            result=vec4(hi>0.?1.:0.,lo==1.?1.:0.,1.,1.);
          }`,{uSource:PIXI.Texture.WHITE});
        quad=new PIXI.Mesh(geometry,shader);
        quad.state.blend=false;
        buffer=gl.createBuffer();
        if(!buffer)throw Error('No pack buffer');
      }
      function schedule(){
        if(!waiting){waiting=true;requestAnimationFrame(pump);}
      }
      function pump(){
        waiting=false;
        if(disabled||gl.isContextLost()||!queue.length&&!task)return;
        try{
          if(task){
            const status=gl.clientWaitSync(task.sync,0,0);
            if(status===gl.TIMEOUT_EXPIRED){schedule();return;}
            if(status===gl.WAIT_FAILED)throw Error('GPU summary fence failed');
            gl.deleteSync(task.sync);task.sync=null;
            if(!task.tex.destroyed&&saved.get(task.tex)===task){
              const pixels=new Uint8Array(task.length);
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
              try{gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,pixels)}finally{gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)}
              for(let i=2;i<pixels.length;i+=4)if(pixels[i]!==255)throw Error('Incomplete coverage map');
              task.pixels=pixels;
              count.summaries++;count.bytes+=pixels.length;
            }
            task=null;
          }
          while(queue.length){
            const item=queue.shift();
            if(item.tex.destroyed||saved.get(item.tex)!==item)continue;
            if(!quad)create();
            const {cols,rows}=item;
            if(!target)target=PIXI.RenderTexture.create({width:cols,height:rows,resolution:1});
            if(target.width!==cols||target.height!==rows)target.resize(cols,rows);
            const prior=r.renderTexture.current;
            try{
              quad.shader.uniforms.uSource=item.tex;
              r.render(quad,{renderTexture:target,clear:true});
              r.renderTexture.bind(target);
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
              gl.bufferData(gl.PIXEL_PACK_BUFFER,item.length,gl.STREAM_READ);
              gl.readPixels(0,0,cols,rows,gl.RGBA,gl.UNSIGNED_BYTE,0);
              task=item;task.sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
              if(!task.sync)throw Error('Fence unavailable');
            }finally{
              gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
              quad.shader.uniforms.uSource=PIXI.Texture.WHITE;
              r.renderTexture.bind(prior);
            }
            schedule();return;
          }
        }catch(e){fail(e)}
      }
      function tiles(tex,hash){
        const hit=saved.get(tex);
        if(hit&&hit.hash===hash&&hit.dirty===tex.baseTexture.dirtyId)return hit;
        if(queue.length>=48)return;
        const cols=Math.ceil(tex.width/S),rows=Math.ceil(tex.height/S);
        const item={tex,hash,dirty:tex.baseTexture.dirtyId,cols,rows,length:4*cols*rows};
        saved.set(tex,item);queue.push(item);schedule();
        return item;
      }
      function build(layers){
        const groups=new Map();
        let area=0,empty=0,covered=0,drawn=0,rects=0;
        for(let k=layers.length-1;k>=0;k--){
          const v=layers[k],{tex,cols,rows,pixels}=v.item,w=tex.width,h=tex.height;
          const key=[w,h,...v.p,v.m.a,v.m.d,v.m.tx,v.m.ty].join(',');
          let mask=groups.get(key);
          if(!mask)groups.set(key,mask=new Uint8Array(cols*rows));
          const runs=[];
          let above=new Map();
          area+=w*h;
          for(let y=0;y<rows;y++){
            const next=new Map();
            let left=-1;
            for(let x=0;x<=cols;x++){
              const i=x+y*cols;
              let keep=false;
              if(x<cols){
                const size=Math.min(S,w-x*S)*Math.min(S,h-y*S);
                if(!pixels[i*4])empty+=size;
                else if(mask[i])covered+=size;
                else{drawn+=size;keep=true;}
                if(pixels[i*4+1]===255)mask[i]=1;
              }
              if(keep&&left===-1)left=x;
              if(!keep&&left!==-1){
                const key=left*65536+x;
                let span=above.get(key);
                if(!span){span={x:left*S,X:Math.min(w,x*S),y:y*S};runs.push(span)}
                span.Y=Math.min(h,(y+1)*S);next.set(key,span);left=-1;
              }
            }
            above=next;
          }
          rects+=runs.length;
          if(runs.length>512)throw Error('Excessive portrait fragmentation');
          const uv=[],idx=[],p=v.p,local=[];
          for(const {x,y,X,Y} of runs){
            const i=uv.length/2;
            idx.push(i,i+1,i+2,i+1,i+3,i+2);
            uv.push(x/w,y/h,X/w,y/h,x/w,Y/h,X/w,Y/h);
          }
          for(let i=0;i<uv.length;i+=2)local.push(p[0]+uv[i]*(p[2]-p[0]),p[1]+uv[i+1]*(p[5]-p[1]));
          v.bounds=null;v.local=local;v.batch={_texture:tex,worldAlpha:1,blendMode:0,_tintRGB:0xffffff,
            vertexData:new Float32Array(uv.length),uvs:new Float32Array(uv),indices:new Uint16Array(idx)};
        }
        count.plans++;count.last={area,drawn,covered,empty,rects,layers:layers.length};
      }
      const standardUV=[0,0,1,0,0,1,1,1];
      function prepare(){
        active.clear();
        if(disabled||globalThis.KDVisibilityOff||KDSubmeshEditor||KDToggles.ModelMultisample)return;
        const c=KDCurrentModels.get(KinkyDungeonPlayer)?.Containers.get(KDMAINPORTRAITID);
        const version=globalThis.KDPlayStats?.();
        if(!c?.Mesh?.visible||!version||version.disabled||!c.Mesh.renderable)return;
        for(let parent=c.Mesh;parent;parent=parent.parent){
          if(!parent.visible||!parent.renderable||parent.mask||parent.filters?.length||
             parent.cacheAsBitmap||parent.cullable)return;
        }
        if(revision!==version.copies){
          revision=version.copies;plan=[];queue.length=0;saved=new WeakMap();
        }
        let change=false,all=true;
        const layers=[];
        for(const s of c.Submeshes.values())if(s.mesh)known.set(s.mesh,s);
        for(const o of c.Mesh.children){
          const s=known.get(o),m=o.worldTransform,t=o.texture;
          if(!s||s.mesh!==o||!Object.isExtensible(o)||s.rt===t||s.hash!==s.lhash||!t?.valid||o.constructor!==PIXI.SimplePlane||
             o.worldAlpha!==1||!o.visible||!o.renderable||o.mask||o.filters?.length||o.roundPixels||
             o.shader?.constructor!==PIXI.MeshMaterial||o.shader.pluginName!=='batch'||!o.shader.batchable||
             o.render!==PIXI.SimplePlane.prototype.render||o.cullable||o.cacheAsBitmap||
             t.rotate||t.trim||t.frame.x||t.frame.y||o.drawMode!==PIXI.DRAW_MODES.TRIANGLES||
             o.tint!==0xffffff||o.blendMode!==0||m.b!==0||m.c!==0||o.children.length||
             o._render!==PIXI.SimplePlane.prototype._render||Object.hasOwn(o,'_render')||
             t.width!==t.baseTexture.realWidth||t.height!==t.baseTexture.realHeight)continue;
          const p=o.geometry.buffers[0].data;
          const uv=o.geometry.buffers[1].data;
          if(uv.length!==8||standardUV.some((d,i)=>uv[i]!==d)||p.length!==8||p[0]!==p[4]||p[1]!==p[3]||p[2]!==p[6]||p[5]!==p[7]||
             Math.abs((p[2]-p[0])*m.a*r.resolution)<t.width*0.75||
             Math.abs((p[5]-p[1])*m.d*r.resolution)<t.height*0.75)continue;
          const item=tiles(t,s.hash);
          if(!item?.pixels){all=false;continue;}
          const prev=plan[layers.length];
          if(!prev||prev.o!==o||prev.item!==item||prev.m.a!==m.a||prev.m.d!==m.d||prev.m.tx!==m.tx||prev.m.ty!==m.ty||prev.p.some((a,i)=>p[i]!==a)){
            change=true;
            layers.push({o,item,p:p.slice(),m:m.clone()});
          }else layers.push(prev);
        }
        if(!all||!layers.length){plan=[];return;}
        if(change||plan.length!==layers.length){build(layers);plan=layers;}
        for(const v of plan)active.set(v.o,v);
      }
      function submit(o,box){
        const v=active.get(o);
        if(!v)return o._render(r);
        const {m,local,batch}=v,d=batch.vertexData;
        if(!local.length){count.skipped++;return;}
        if(!v.bounds){
          let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
          for(let i=0;i<d.length;i+=2){
            d[i]=m.a*local[i]+m.tx;d[i+1]=m.d*local[i+1]+m.ty;
            x=Math.min(x,d[i]);y=Math.min(y,d[i+1]);X=Math.max(X,d[i]);Y=Math.max(Y,d[i+1]);
          }
          v.bounds={x,y,X,Y};
        }
        const b=v.bounds;
        if(b.X<0||b.Y<0||b.x>r.screen.width||b.y>r.screen.height||
           box&&(b.X*scale<box.x||b.Y*scale<box.y||b.x*scale>box.X||b.y*scale>box.Y)){
          count.outside++;return;
        }
        r.batch.setObjectRenderer(r.plugins.batch);r.plugins.batch.render(batch);count.batches++;
      }
      const outside=[];
      function clipped(){submit(this)}
      function omit(){count.offscreen++}
      function full(){
        // Only prune foreground leaves after a complete, supported scene walk.
        // The filtered map and any mask draws must retain their original inputs.
        outside.length=0;
        if(valid&&cut)for(let i=cut;i<n;i++){
          const a=list[i],o=a.o;
          if((a.X<0||a.Y<0||a.x>W||a.y>H)&&!a.clipped&&!o.children.length&&
             !active.has(o)&&!Object.hasOwn(o,'_render')&&Object.isExtensible(o))outside.push(o);
        }
        if(!active.size&&!outside.length)return native.call(stage,r);
        try{
          for(const o of outside)o._render=omit;
          for(const o of active.keys())o._render=clipped;
          return native.call(stage,r);
        }finally{
          for(const o of active.keys())if(o._render===clipped)delete o._render;
          for(const o of outside)if(o._render===omit)delete o._render;
          outside.length=0;
        }
      }
      return {prepare,full,submit,clean,fail,active};
    }
    const visibility=portraitVisibility();
    function release(){
      valid=ready=false;old.length=list.length=0;
      if(back){back.destroy(false);cache.destroy(true);back=cache=null;}
    }
    r.view.addEventListener('webglcontextlost',()=>{valid=ready=false});
    r.view.addEventListener('webglcontextrestored',release);
    r.on('resize',release);
    document.addEventListener('visibilitychange',()=>{valid=ready=false});
    globalThis.KDRegionInvalidate=()=>{valid=ready=false;visibility.clean()};
    // These built-in image sheets are sampled to bake model layers and
    // masks. A cold backing can be recreated from its decoded source. Never
    // evict render targets, mod assets or recently rebound sheets here.
    const sheets=new WeakMap(),pooled=new WeakMap();
    let nextSweep=0;
    function trimSheets(){
      const now=performance.now();
      if(now<nextSweep||gl.isContextLost())return;
      nextSweep=now+500;
      const list=r.texture.managedTextures,uid=r.CONTEXT_UID;
      // The filter pool contains only returned scratch targets. Retire at
      // most one backing per sweep, leaving the reusable Pixi object intact.
      // Never touch a bound surface or a target owned by the game.
      const pool=r.filter?.texturePool?.texturePool;
      if(pool&&r.filter.defaultFilterStack?.length===1){
        sweep:for(const bucket of Object.values(pool)){
          if(!Array.isArray(bucket))continue;
          for(const t of bucket){
            const b=t?.baseTexture;
            if(!(b instanceof PIXI.BaseRenderTexture)||!b.valid||b.destroyed||!b._glTextures?.[uid]||
               b.realWidth*b.realHeight<1048576||t===r.renderTexture.current||t.filterFrame)continue;
            const entry=pooled.get(b);
            if(!entry||entry.touch!==b.touched){
              pooled.set(b,{touch:b.touched,last:now,cooldown:entry?.cooldown||0});continue;
            }
            if(now-entry.last<10000||now<entry.cooldown||r.textureGC.count-b.touched<90)continue;
            b.dispose();entry.cooldown=now+45000;
            stats.poolBytes=(stats.poolBytes||0)+4*b.realWidth*b.realHeight;
            break sweep;
          }
        }
      }
      let count=0;
      for(let i=list.length-1;i>=0&&count<3;i--){
        const b=list[i];
        if(!b?.valid||b.framebuffer||b.destroyed||!b._glTextures?.[uid]||
           b.realWidth*b.realHeight<1048576||!(b.resource?.source?.width>0)||
           !/\/TextureAtlas\/(?:displacement|(?:models|mobile)\/models_[^/]+)_\d+\.webp(?:[?#]|$)/i.test(b.resource.src))continue;
        let record=sheets.get(b);
        if(!record){
          record={touch:b.touched,last:now,cooldown:0};sheets.set(b,record);
        }
        if(record.touch!==b.touched){record.touch=b.touched;record.last=now;continue}
        const age=b.resource.src.includes('/displacement_')?3500:15000;
        if(now-record.last<age||now<record.cooldown||r.textureGC.count-b.touched<30)continue;
        b.dispose();count++;record.cooldown=now+45000;
        stats.coldBytes=(stats.coldBytes||0)+4*b.realWidth*b.realHeight;
      }
    }
    function damage(x,y,X,Y){
      x=Math.max(0,x);y=Math.max(0,y);X=Math.min(W,X);Y=Math.min(H,Y);
      if(X<=x||Y<=y||reason)return;
      for(let i=0;i<boxes.length;){
        const b=boxes[i];
        const l=Math.min(x,b.x),t=Math.min(y,b.y),h=Math.max(X,b.X),v=Math.max(Y,b.Y);
        if((h-l)*(v-t) <= (X-x)*(Y-y)+(b.X-b.x)*(b.Y-b.y)+5000*scale*scale){
          boxes.splice(i,1);x=l;y=t;X=h;Y=v;i=0;
        }else i++;
      }
      boxes.push({x,y,X,Y});
      if(boxes.length>12)reason='many';
    }
    // Keep old screen bounds for removals as well as moves. Plane buffers can
    // be marked updated every tick even when every vertex is identical.
    function leaf(o,mesh){
      let a=records.get(o);
      if(!a){a={seen:-2};records.set(o,a);}
      const m=o.worldTransform,t=o.texture,b=t?.baseTexture,g=o.geometry;
      let changed=a.seen!==frame-1||a.a!==m.a||a.b!==m.b||a.c!==m.c||a.d!==m.d||
        a.tx!==m.tx||a.ty!==m.ty||a.alpha!==o.worldAlpha||a.tint!==o.tint||a.blend!==o.blendMode||
        a.t!==t||a.tid!==t?._updateID||a.bid!==b?.dirtyId||a.base!==b||a.good!==t?.valid||
        a.ax!==o.anchor?.x||a.ay!==o.anchor?.y||a.round!==o.roundPixels||a.g!==g||
        a.dirty!==g?.dirty||a.plugin!==o.pluginName||a.style!==o._style?.styleID||a.text!==o._text||a.batch!==g?.batchDirty;
      if(mesh){
        const buffers=g.buffers;
        for(let k=0;k<buffers.length;k++){
          const v=buffers[k],prev=(a.buffers||=[])[k];
          if(!prev||prev.id!==v._updateID||prev.ref!==v){
            if(!prev||prev.ref!==v||prev.data.length!==v.data.length){
              a.buffers[k]={ref:v,id:v._updateID,data:v.data.slice()};changed=true;
            }else{
              if(!changed)for(let i=0;i<v.data.length;i++)if(v.data[i]!==prev.data[i]){changed=true;break;}
              prev.data.set(v.data);prev.id=v._updateID;
            }
          }
        }
      }
      if(a.seen===frame-1){
        if(a.order<seq||a.prefix!==!cut)reason='order';
        seq=a.order;
        if(changed)damage(a.x,a.y,a.X,a.Y);
      }
      if(changed){
        const rect=o.getBounds(true);
        a.x=Math.floor(rect.x*scale)-3;a.y=Math.floor(rect.y*scale)-3;
        a.X=Math.ceil(rect.right*scale)+3;a.Y=Math.ceil(rect.bottom*scale)+3;
        if(!Number.isFinite(a.x+a.y+a.X+a.Y))reason='bounds';
        if(!cut)reason='background';
        // Minimap zoom combines antialiased vector lines with scaled text.
        // Keep Pixi's original batching while that transform is changing.
        if(o===kdminimap||o.parent===kdminimap)reason='minimap';
        damage(a.x,a.y,a.X,a.Y);
        a.a=m.a;a.b=m.b;a.c=m.c;a.d=m.d;a.tx=m.tx;a.ty=m.ty;a.alpha=o.worldAlpha;
        a.tint=o.tint;a.blend=o.blendMode;a.t=t;a.tid=t?._updateID;a.bid=b?.dirtyId;
        a.base=b;a.good=t?.valid;a.ax=o.anchor?.x;a.ay=o.anchor?.y;a.round=o.roundPixels;
        a.g=g;a.dirty=g?.dirty;a.plugin=o.pluginName;a.style=o._style?.styleID;a.text=o._text;a.batch=g?.batchDirty;
      }
      a.seen=frame;a.order=n;a.prefix=!cut;a.minimap=o===kdminimap||o.parent===kdminimap;a.o=o;list[n++]=a;
    }
    function empty(o){
      return !o.visible||!o.renderable||o.worldAlpha<=0||
        (o.constructor===PIXI.Container && o.render===PIXI.Container.prototype.render &&
        o._render===PIXI.Container.prototype._render && o.children.every(empty));
    }
    // A rectangular scroll mask entirely outside a damage box cannot affect
    // it. Track its shape and force a full render on any overlap or change.
    const clips=[],priorClips=[];
    function visit(o,clipped=false){
      if(!o.visible||!o.renderable||o.worldAlpha<=0)return true;
      if(o.mask&&empty(o))return true;
      if(o.mask){
        const mask=o.mask;
        if(!cut||o.constructor!==PIXI.Container||mask.constructor!==PIXI.Graphics||
            !mask.isFastRect()||mask.worldTransform.b||mask.worldTransform.c)return false;
        const b=mask.getBounds(true),i=clips.length,prior=priorClips[i];
        if(!prior||prior.o!==o||prior.b.x!==b.x||prior.b.y!==b.y||prior.b.width!==b.width||prior.b.height!==b.height)reason='mask';
        clips.push({o,b:b.clone()});clipped=true;
      }
      if(o.cullable||o.cacheAsBitmap)return false;
      if(o===kdmapboard){
        const f=o.filters;
        if(!f||!(f.length===3&&f[0]===kdmultiplyfilter&&f[1]===kdfogfilter&&f[2]===kdgammafilter||
            f.length===1&&f[0]===kdgammafilter)||f.some(x=>!x.enabled))return false;
      }else if(o.filters?.length){
        if(o===kdgamesound&&!o.children.length)return true;
        return false;
      }
      const c=o.constructor;
      if(c!==PIXI.Container){
        const mesh=c===PIXI.SimplePlane,graphics=c===PIXI.Graphics;
        if(!mesh&&!graphics&&c!==PIXI.Sprite&&c!==PIXI.Text ||
           (o.pluginName&&o.pluginName!=='batch')||o.render!==c.prototype.render||o._render!==c.prototype._render||
           (mesh?o.shader?.constructor!==PIXI.MeshMaterial:(!graphics&&o.shader))||
           o.texture?.baseTexture?.resource instanceof PIXI.VideoResource)return false;
        if(c===PIXI.Text)o.updateText(true);
        leaf(o,mesh);list[n-1].clipped=clipped;
        for(const child of o.children)if(!visit(child,clipped))return false;
      }else{
        if(o!==stage&&(o.render!==PIXI.Container.prototype.render||o._render!==PIXI.Container.prototype._render))return false;
        for(const child of o.children)if(!visit(child,clipped))return false;
      }
      if(o===kdmapboard)cut=n;
      return true;
    }
    // Cache precisely what Pixi produced through the last map filter, including
    // the underlying background. Nothing after that layer is in this texture.
    function snapshot(){
      r.batch.flush();
      if(!cache){
        cache=PIXI.RenderTexture.create({width:W,height:H,resolution:1,format:PIXI.FORMATS.RGB,scaleMode:PIXI.SCALE_MODES.NEAREST});
        back=new PIXI.Sprite(cache);
        back.worldTransform.set(1/scale,0,0,-1/scale,0,H/scale);
        back.transform._worldID++;
      }
      r.texture.bind(cache.baseTexture,0);
      if(r.texture.currentLocation!==0){gl.activeTexture(gl.TEXTURE0);r.texture.currentLocation=0;}
      gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,W,H);
      if(!stats.copies){
        stats.copyError=gl.getError();
        if(stats.copyError){stop=true;release();return;}
      }
      stats.copies++;ready=true;
    }
    function drawFull(capture,checkOnly=false){
      if(checkOnly){r.renderTexture.clear();return native.call(stage,r)}
      r.renderTexture.clear();
      if(!capture)return visibility.full();
      const draw=kdmapboard.render;
      kdmapboard.render=function(renderer){
        const ret=draw.call(this,renderer);
        if(renderer===r&&!r.renderTexture.current)snapshot();
        return ret;
      };
      try{return visibility.full()}finally{delete kdmapboard.render;}
    }
    // Replay overlapping foreground leaves in display order over the opaque
    // snapshot. Flush before changing the clip used by Pixi's batch renderer.
    function partial(){
      if(!boxes.length){stats.unchanged++;return;}
      gl.enable(gl.SCISSOR_TEST);
      try{
        for(const box of boxes){
          gl.scissor(box.x,H-box.Y,box.X-box.x,box.Y-box.y);
          back.render(r);
          for(let i=cut;i<n;i++){
            const a=list[i];
            if(!a.clipped&&a.X>box.x&&a.Y>box.y&&a.x<box.X&&a.y<box.Y)visibility.submit(a.o,box);
          }
          r.batch.flush();
        }
      }finally{gl.disable(gl.SCISSOR_TEST);}
      stats.partial++;stats.rects+=boxes.length;
    }
    let stamp=[];
    function update(){
      const f=kdfogfilter.uniforms,m=kdmapboard.worldTransform;
      const next=[kdmapboard.filterArea?.x,kdmapboard.filterArea?.y,kdmapboard.filterArea?.width,kdmapboard.filterArea?.height,
        kdmapboard,kdmapboard.filters.length,m.a,m.b,m.c,m.d,m.tx,m.ty,
        f.lightmap?.baseTexture.dirtyId,kdmultiplyfilter.uniforms.lightmap?.baseTexture.dirtyId,
        kdmultiplyfilter.uniforms.lightmap,f.lightmap,f.brightness,f.brightness_rate,f.contrast,
        f.contrast_rate,f.saturation,kdgammafilter.uniforms.gamma[0],r.background.color,r.background.alpha];
      if(next.some((v,i)=>v!==stamp[i]))reason='light';
      stamp=next;
    }
    // Development-only opt-in. Ordinary play never reads pixels back to the CPU.
    function check(){
      const read=()=>{const a=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,a);return a};
      const a=read();drawFull(false,true);r.batch.flush();const b=read();
      let count=0,max=0;
      for(let i=0;i<a.length;i++)if(a[i]!==b[i]){
        if(!count)stats.where=[Math.floor(i/4)%W,H-1-Math.floor(i/4/W),a[i],b[i]];
        count++;max=Math.max(max,Math.abs(a[i]-b[i]));
      }
      stats.diff+=count;stats.checks++;stats.max=Math.max(max,stats.max);stats.gl=stats.gl||gl.getError();
    }
    function frameDraw(){
      visibility.active.clear();
      frame++;n=cut=seq=boxes.length=clips.length=0;
      if(W!==gl.drawingBufferWidth||H!==gl.drawingBufferHeight||scale!==r.resolution){
        release();W=gl.drawingBufferWidth;H=gl.drawingBufferHeight;scale=r.resolution;
      }
      reason=!valid?'start':turn!==KinkyDungeonCurrentTick||map!==KDMapData||screen!==KinkyDungeonDrawState?'turn':'';
      turn=KinkyDungeonCurrentTick;map=KDMapData;screen=KinkyDungeonDrawState;
      try{visibility.prepare()}catch(e){visibility.fail(e)}
      if(!visit(stage)||!cut){
        valid=ready=false;old.length=list.length=0;stats.full++;stats.unsupportedFrames=(stats.unsupportedFrames||0)+1;
        const result=drawFull(false);
        if(globalThis.KDRegionAudit&&visibility.active.size&&frame%9===0){r.batch.flush();check()}
        return result;
      }
      if(clips.length!==priorClips.length)reason='mask';
      priorClips.length=0;for(const clip of clips)priorClips.push(clip);
      update();
      for(const a of old)if(a.seen!==frame){
        if(a.prefix)reason='background';
        if(a.minimap)reason='minimap';
        damage(a.x,a.y,a.X,a.Y);
      }
      list.length=n;old.length=0;for(let i=0;i<n;i++)old.push(list[i]);
      valid=true;
      let area=0;
      for(const b of boxes)area+=(b.X-b.x)*(b.Y-b.y);
      // Do not split the antialiased minimap and labels across batches
      // when a tooltip or highlight overlaps them.
      const mini=records.get(kdminimap);
      if(!reason&&mini?.seen===frame&&boxes.some(b=>mini.X>b.x&&mini.Y>b.y&&mini.x<b.X&&mini.y<b.Y))
        reason='minimap';
      for(const {b} of clips)if(boxes.some(v=>v.X>b.x*scale-3&&v.Y>b.y*scale-3&&v.x<b.right*scale+3&&v.y<b.bottom*scale+3))reason='mask';
      if(ready&&!cache.baseTexture._glTextures[r.CONTEXT_UID])reason='evicted';
      if(!reason&&(area>W*H*.40||boxes.length>6))reason='large';
      if(reason||!ready){
        ready=false;stats.full++;
        const key=reason||'capture';stats.reasons[key]=(stats.reasons[key]||0)+1;
        const result=drawFull(!reason);
        if(globalThis.KDRegionAudit&&visibility.active.size&&frame%7===0){r.batch.flush();check()}
        return result;
      }
      stats.area+=area/(W*H);
      partial();
      if(globalThis.KDRegionAudit&&frame%11===0)check();
    }
    stage.render=function(renderer){
      if(!pending||renderer!==r)return native.apply(this,arguments);
      pending=false;
      try{return frameDraw()}catch(e){
        stats.errors++;stats.message=String(e.stack||e).slice(0,460);stop=true;
        release();return drawFull(false,true);
      }
    };
    system.render=function(o,opts){
      if(opts?.renderTexture){
        // LoadSingleTextureAtlas discards these 100x100 previews. Keep the
        // sheets in Assets and let Pixi upload each one on first real use.
        const t=opts.renderTexture;
        if(opts.blit===true&&opts.clear===true&&t.width===100&&t.height===100&&t.baseTexture?.resolution===1&&
          o?.constructor===PIXI.Sprite&&!o.parent&&!o.filters?.length&&!o.children?.length&&
          typeof KDLoadingFinishedSet!=='undefined'&&!KDLoadingFinishedSet&&
          /\/TextureAtlas\/displacement_\d+\.webp(?:[?#]|$)/i.test(o.texture?.baseTexture?.resource?.src)){
          stats.warmersSkipped++;
          return;
        }
        return render.apply(this,arguments);
      }
      if(o===stage&&!stop&&KinkyDungeonState==='Game'&&!globalThis.KDRegionsOff)trimSheets();
      if(o!==stage||stop||opts?.clear===false||opts?.transform||opts?.skipUpdateTransform||
        !r.background.clearBeforeRender||stage.render!==hook||globalThis.KDRegionsOff||
        KinkyDungeonState!=='Game'||KinkyDungeonDrawState!=='Game'||!kdmapboard.visible||
        !kdmapboard.filters||r.view.width*r.view.height>8400000){
        valid=ready=false;old.length=list.length=0;
        if((cache||visibility.active.size)&&(KinkyDungeonState!=='Game'||stop||globalThis.KDRegionsOff)){
          release();visibility.clean();
        }
        return render.apply(this,arguments);
      }
      pending=true;
      try{return render.call(this,o,{...opts,clear:false})}finally{pending=false}
    };
    const hook=stage.render;
  }
})();
