// SPDX-License-Identifier: MIT
// World-space 2D shadow rays. The only output is a transparent ground layer
// between the map (-2) and fog (-1.1). Leave KD's gameplay grids untouched.
(()=>{
 'use strict';
 if(globalThis.RKShadows)return;
 const TTL=85,MAX_LIGHTS=384,MAX_RADIUS=16,N=8;
 const cache=new Map(),casters=[];
 let mode=globalThis.rustedGraphics?.running?.shadows||'off';
 let map,lights,tick,dirty=true,previous='',lastCamera='',lastActors='',serial=0;
 let surface,terrain,blockers,vision;
 const stats={hits:0,builds:0,invalidations:0,expired:0,evicted:0,rays:0,tiles:0,bounces:0,
  uploads:0,active:0,errors:0};
 function hide(){
  if(surface)surface.sprite.visible=false;
  previous='';dirty=true;stats.active=0;
 }
 function setMode(value){
  if(!['off','ray','path'].includes(value))return mode;
  if(mode!==value){mode=value;hide()}
  return mode;
 }
 function capture(data){
  // KD already collected map, projectile, effect and mod lights. Keep the
  // list even when switched off so the menu can re-enable it mid-turn.
  if(map!==KDMapData){cache.clear();hide();map=KDMapData}
  lights=data;dirty=true;
 }
 function begin(){
  if(mode==='off')return;
  if(!lights||map!==KDMapData||KinkyDungeonState!=='Game'||!kdgameboard.visible){
   hide();return;
  }
  casters.length=0;
  return casters;
 }
 function expire(now){
  if(now===tick)return;
  if(now<tick)cache.clear(); // load or tick rollover
  for(const [key,e] of cache)if(now-e.used>=TTL){cache.delete(key);stats.expired++}
  tick=now;dirty=true;
 }
 function solid(x,y){
  return x<0||y<0||x>=map.GridWidth||y>=map.GridHeight||
   !KinkyDungeonTransparentObjects.includes(KinkyDungeonMapGet(x,y))||
   (KDLightBlockers.size>0&&KDLightBlockers.has(x+','+y));
 }
 // Compare only the light's own disk, including tiles touching its rim.
 // The emitter tile is checked separately. Never key on the player,
 // camera, frame count or the identity of KD's regenerated light list.
 function footprint(e,fill){
  const {size,originX,originY,blocked,radius}=e,r=size>>1;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const dx=Math.max(0,Math.abs(x-r)-.5),dy=Math.max(0,Math.abs(y-r)-.5);
   if(dx*dx+dy*dy>=radius*radius||x===r&&y===r)continue;
   const i=x+y*size,b=+solid(originX+x,originY+y);
   if(fill)blocked[i]=b;
   else if(blocked[i]!==b)return false;
  }
  return true;
 }
 function getLight(key,x,y,radius,sconce){
  let e=cache.get(key);
  if(e&&e.radius===radius&&e.sconce===sconce&&footprint(e,false)){
   stats.hits++;
  }else{
   if(e)stats.invalidations++;
   const r=Math.ceil(radius),size=2*r+1;
   e={id:++serial,lightX:x,lightY:y,radius,size,sconce,offsetY:sconce ? .501 : 0,originX:x-r,originY:y-r,
    blocked:new Uint8Array(size*size),tiles:new Array(size*size)};
   if(sconce)e.blocked[size*size>>1]=1;
   footprint(e,true);stats.builds++;
  }
  e.used=tick;
  cache.delete(key);cache.set(key,e);
  if(cache.size>MAX_LIGHTS){cache.delete(cache.keys().next().value);stats.evicted++}
  return e;
 }
 // The first opaque surface can receive light. Never continue through it.
 // Sample the exposed edge of the sconce's wall row so a ray running along
 // the brickwork doesn't start inside the wall or cut through its neighbour.
 function clear(e,dx,dy,receiver=-1,ox=0,oy=0){
  stats.rays++;
  const {size,blocked,sconce}=e;
  let i=(size*size)>>1;
  if(sconce){
   if(receiver>=0&&Math.abs(dy)<.5)dy=.5;
   i+=size;
   oy=e.offsetY+Math.abs(oy);
  }
  const vx=dx-ox,vy=dy-oy,sx=vx>0?1:-1,sy=vy>0?size:-size;
  const stepx=1/Math.abs(vx),stepy=1/Math.abs(vy);
  let tx=(.5-sx*ox)*stepx,ty=(.5-Math.sign(sy)*(sconce?oy-1:oy))*stepy;
  while(tx<1||ty<1){
   if(Math.abs(tx-ty)<1e-8){
    if(blocked[i+sx]&&blocked[i+sy])return 0;
    i+=sx+sy;tx+=stepx;ty+=stepy;
   }else if(tx<ty){i+=sx;tx+=stepx}
   else{i+=sy;ty+=stepy}
   if(blocked[i])return +(i===receiver);
  }
  return 1;
 }
 function bounce(e){
  if(e.indirect)return;
  const {size,radius,blocked}=e,r=size>>1;
  const direct=new Float32Array(size*size);
  for(let i=0;i<direct.length;i++){
   const x=i%size-r,y=Math.floor(i/size)-r,d=Math.sqrt(x*x+y*y);
   if(!blocked[i]&&d<radius)direct[i]=(1-d/radius)*clear(e,x,y);
  }
  e.indirect=globalThis.RKPathLight.bounce({...e,direct});
  e.diffuse=new Array(size*size);
  stats.bounces++;
 }
 // Smooth the secondary field on the receiving floor. At an opaque edge
 // extend the current side instead of interpolating through the wall.
 function diffuse(e,i){
  if(e.diffuse[i])return e.diffuse[i];
  const {indirect:f,blocked:b,size}=e;
  const out=new Uint8Array(N*N);
  for(let row=0,k=0;row<N;row++)for(let col=0;col<N;col++,k++){
   const u=(col+.5)/N-.5,v=(row+.5)/N-.5;
   const x=u<0?-1:1,y=v<0?-size:size;
   const edgeX=b[i+x]||(x<0?i%size===0:i%size===size-1);
   const edgeY=b[i+y]||i+y<0||i+y>=f.length;
   const dx=edgeX?0:x,dy=edgeY?0:y,a=Math.abs(u),c=Math.abs(v);
   const diagonal=b[i+dx+dy]?f[i]:f[i+dx+dy];
   out[k]=Math.round(1000*((1-c)*((1-a)*f[i]+a*f[i+dx])+c*((1-a)*f[i+dy]+a*diagonal)));
  }
  return e.diffuse[i]=out;
 }
 // Cache the radial energy and the fraction reaching each subpixel. New
 // tiles are sampled only when they actually enter the visible area.
 function tile(e,i,x,y){
  if(e.tiles[i])return e.tiles[i];
  const out=new Uint8Array(N*N*2),receiver=e.blocked[i]?i:-1;
  for(let row=0,k=0;row<N;row++)for(let col=0;col<N;col++,k+=2){
   const dx=x+(col+.5)/N-.5,dy=y+(row+.5)/N-.5,d=Math.sqrt(dx*dx+dy*dy);
   if(d>=e.radius)continue;
   const ox=-dy*.16/d,oy=dx*.16/d;
   out[k]=Math.round(255*(1-d/e.radius));
   let samples=clear(e,dx,dy,receiver)+clear(e,dx,dy,receiver,ox,oy)+clear(e,dx,dy,receiver,-ox,-oy);
   if(samples===1||samples===2){
    samples+=clear(e,dx,dy,receiver,ox/2,oy/2)+clear(e,dx,dy,receiver,-ox/2,-oy/2);
    out[k+1]=51*samples;
   }else out[k+1]=85*samples;
  }
  stats.tiles++;
  return e.tiles[i]=out;
 }
 function makeSurface(w,h,direct){
  if(surface){
   const {sprite}=surface;
   sprite.removeFromParent();sprite.texture.destroy(true);sprite.destroy();
  }
  let image,texture,commit;
  if(direct){
   ({image,texture,commit}=globalThis.KDNative.createRGBA(w,h));
  }else{
   const canvas=document.createElement('canvas');
   canvas.width=w;canvas.height=h;
   const ctx=canvas.getContext('2d',{willReadFrequently:true});
   image=ctx.createImageData(w,h);
   texture=PIXI.Texture.from(canvas,{scaleMode:PIXI.SCALE_MODES.LINEAR});
   commit=()=>{ctx.putImageData(image,0,0);texture.baseTexture.update()};
  }
  const sprite=new PIXI.Sprite(texture);
  sprite.name='RKShadows';sprite.zIndex=-1.5;
  kdgameboard.addChild(sprite);
  return {sprite,direct,commit,w,h,image,energy:new Float32Array(w*h*5)};
 }
 function visible(x,y){
  return x>=0&&y>=0&&x<map.GridWidth&&y<map.GridHeight&&KinkyDungeonVisionGet(x,y)>0;
 }
 function sources(view){
  const active=new Map();
  for(const list of [lights.lights,lights.effecttilelights])for(const l of list||[]){
   if(!l||!Number.isFinite(l.brightness)||l.brightness<=0)continue;
   const x=Math.round(l.x),y=Math.round(l.y);
   if(!(x>=view.x&&x<view.right&&y>=view.y&&y<view.bottom&&visible(x,y)))continue;
   const key=x+y*map.GridWidth;
   if((active.get(key)?.brightness||0)<l.brightness)active.set(key,l);
  }
  const entries=[];
  for(const [key,l] of active){
   const radius=Math.min(MAX_RADIUS,Math.max(1,l.brightness));
   const x=Math.round(l.x),y=Math.round(l.y);
   // KDTorch draws one cell above its effect tile. Other emitters (including
   // projectiles and mod lights) retain their own world-space origins.
   const sconce=l.y_orig===y+1&&solid(x,y);
   if(sconce&&solid(x,y+1))continue;
   const e=getLight(key,x,y,radius,sconce);
   if(mode==='path')bounce(e);
   entries.push({e,color:l.color??0xfffafa});
  }
  return entries;
 }
 // Visible actors cast a short tapering shadow. Intersect the light ray
 // with their footprint independently of the persistent terrain samples.
 function silhouettes(e,view){
  const list=[];
  for(let j=0;j<casters.length;j+=2){
   const x=casters[j]-e.lightX,y=casters[j+1]+.24-e.lightY,d=Math.hypot(x,y-e.offsetY);
   const tx=Math.round(x),ty=Math.round(y),wx=e.lightX+tx,wy=e.lightY+ty;
   if(!(d>.45&&d<e.radius&&wx>=view.x&&wx<view.right&&wy>=view.y&&wy<view.bottom&&visible(wx,wy)))continue;
   const i=(e.size*e.size>>1)+tx+ty*e.size;
   if(e.blocked[i])continue;
   const p=Math.floor((x-tx+.5)*N)+N*Math.floor((y-ty+.5)*N);
   if(tile(e,i,tx,ty)[2*p+1])list.push({x,y,ux:x/d,uy:(y-e.offsetY)/d,length:Math.min(2.4,.6+.36*d)});
  }
  return list;
 }
 function accumulate(e,color,view,actors){
  const {energy,w}=surface,{size,originX,originY,lightX,lightY}=e;
  const red=(color>>16&255)/255,green=(color>>8&255)/255,blue=(color&255)/255;
  for(let y=Math.max(view.y,originY);y<Math.min(view.bottom,originY+size);y++)
   for(let x=Math.max(view.x,originX);x<Math.min(view.right,originX+size);x++){
    const i=x-originX+(y-originY)*size;
    if(!visible(x,y))continue;
    const wall=e.blocked[i];
    const dx=x-lightX,dy=y-lightY;
    if(dx*dx+dy*dy>(e.radius+.71)**2)continue;
    const pixels=tile(e,i,dx,dy),bouncePixels=!wall&&mode==='path'?diffuse(e,i):null;
    const start=((x-view.x)+(y-view.y)*w)*N;
    for(let row=0,k=0;row<N;row++)for(let col=0;col<N;col++,k+=2){
     if(!pixels[k])continue;
     const idx=(start+row*w+col)*5;
     let lit=pixels[k+1]/255;
     const weight=pixels[k]/255;
     if(lit&&actors.length){
      const px=dx+(col+.5)/N-.5,py=dy+(row+.5)/N-.5;
      for(const a of actors){
       const u=px-a.x,v=py-a.y,along=u*a.ux+v*a.uy;
       if(along<-.12||along>=a.length)continue;
       const side=Math.abs(u*a.uy-v*a.ux),t=along/a.length;
       const coverage=Math.max(0,Math.min(1,(.32+.13*t-side)/(.08+.12*t)));
       lit*=1-.8*coverage*(1-t);
      }
     }
     const indirect=bouncePixels?bouncePixels[k>>1]*.001:0;
     // Fade the warm surface reflection into KD's existing ambient light.
     const direct=weight*lit;
     const glow=wall?direct*(.045+.18*weight**3):direct*.045+indirect*1.8;
     energy[idx]+=direct+indirect*3;
     if(!wall)energy[idx+1]+=weight-direct;
     energy[idx+2]+=glow*red;
     energy[idx+3]+=glow*green;
     energy[idx+4]+=glow*blue;
    }
   }
 }
 function composite(entries,view){
  const {energy,image,commit,w,sprite}=surface;
  energy.fill(0);
  for(const {e,color,actors} of entries)accumulate(e,color,view,actors);
  const rgba=image.data;
  // The canvas can span the whole viewport even for a single torch. Clear
  // stale pixels in bulk and only shade the visible part of its light field.
  rgba.fill(0);
  const width=(view.right-view.x)*N,height=(view.bottom-view.y)*N;
  let left=width,top=height,right=0,bottom=0;
  for(let y=0;y<height;y++)for(let x=0,k=y*w*5,p=y*w*4;x<width;x++,k+=5,p+=4){
   const lit=energy[k],shade=energy[k+1];
   if(!lit&&!shade)continue;
   // Let overlapping unblocked lights fill a shadow. The cap retains the
   // underlying tile detail and prevents stacks of lights whitening a room.
   const dark=.69*shade/(.42+shade+lit*2);
   const r=energy[k+2],g=energy[k+3],b=energy[k+4],peak=Math.max(r,g,b);
   const glow=Math.min(.21,peak),alpha=dark*(1-glow)+glow;
   rgba[p+3]=255*alpha;
   if(rgba[p+3]){
    const scale=peak?255*glow/peak/alpha:0;
    rgba[p]=r*scale;rgba[p+1]=g*scale;rgba[p+2]=b*scale;
    left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+1);bottom=y+1;
   }
  }
  commit();stats.uploads++;
  // Keep the original UVs. A one-texel rim covers linear filtering, even
  // when the camera is scrolling between two tiles.
  const base=sprite.texture.baseTexture;
  if(globalThis.KDNative&&base)base.rkLightBounds=[left-1,top-1,right+1,bottom+1];
 }
 function render(cx,cy){
  expire(KinkyDungeonCurrentTick);
  const cell=KinkyDungeonGridSizeDisplay;
  // The parent already has KD's fractional scroll transform. A sub-tile
  // camera move repositions the sprite without changing any world rays.
  const left=cx-kdgameboard.x/cell,top=cy-kdgameboard.y/cell;
  const x=Math.floor(left),y=Math.floor(top);
  const right=Math.ceil(left+KinkyDungeonGridWidthDisplay),bottom=Math.ceil(top+KinkyDungeonGridHeightDisplay);
  const cols=Math.ceil(KinkyDungeonGridWidthDisplay)+1,rows=Math.ceil(KinkyDungeonGridHeightDisplay)+1;
  if(!(cell>0&&cols>1&&rows>1&&cols*rows<=16384)){hide();return}
  const camera=[cx,cy,x,y,right,bottom,cell].join(',');
  for(let i=0;i<casters.length;i++)casters[i]=Math.round(casters[i]*N)/N;
  const actors=casters.join(',');
  const direct=!!(globalThis.KDNative?.directLighting&&typeof globalThis.KDNative.createRGBA==='function');
  if(surface&&surface.direct!==direct)dirty=true;
  if(!dirty&&lastCamera===camera&&actors===lastActors&&map.Grid===terrain&&
     KDLightBlockers===blockers&&KDMapExtraData.VisionGrid===vision)return;
  terrain=map.Grid;blockers=KDLightBlockers;vision=KDMapExtraData.VisionGrid;
  lastCamera=camera;lastActors=actors;dirty=false;
  const entries=sources({x,y,right,bottom});
  stats.active=entries.length;
  if(!entries.length){
   if(surface)surface.sprite.visible=false;
   previous='';return;
  }
  // Anchor the composite to the lit part of the map. A pan that keeps
  // this rectangle in view moves one sprite without a new pixel upload.
  let minX=right,minY=bottom,maxX=x,maxY=y;
  for(const {e} of entries){
   minX=Math.min(minX,e.originX);minY=Math.min(minY,e.originY);
   maxX=Math.max(maxX,e.originX+e.size);maxY=Math.max(maxY,e.originY+e.size);
  }
  const view={x:Math.max(x,0,minX),y:Math.max(y,0,minY),
   right:Math.min(right,map.GridWidth,maxX),bottom:Math.min(bottom,map.GridHeight,maxY)};
  const w=cols*N,h=rows*N;
  if(!surface||surface.direct!==direct||surface.w!==w||surface.h!==h||surface.sprite.destroyed){
   surface=makeSurface(w,h,direct);previous='';
  }
  const sprite=surface.sprite;
  sprite.position.set((view.x-cx)*cell,(view.y-cy)*cell);sprite.scale.set(cell/N);
  sprite.visible=true;
  // A change to visibility only changes the composite, never the light.
  let signature=[mode,view.x,view.y,view.right,view.bottom].join('|');
  for(const entry of entries){
   signature+='|'+entry.e.id+':'+entry.color;
   // Moving behind a wall or outside this light cannot change its shadow.
   entry.actors=silhouettes(entry.e,view);
   for(const a of entry.actors)signature+=';'+a.x+','+a.y;
  }
  signature+='|';
  for(let j=view.y;j<view.bottom;j++)for(let i=view.x;i<view.right;i++)signature+=visible(i,j)?'1':'0';
  if(signature===previous)return;
  composite(entries,view);previous=signature;
 }
 function draw(cx,cy){
  try{render(cx,cy)}
  catch(err){
   hide();stats.errors++;
   if(stats.errors===1)console.warn('[Rusted Kinks] Skipping 2D lighting',err);
  }
 }
 globalThis.RKShadows={capture,begin,draw,setMode,stats:()=>({...stats,mode,cached:cache.size})};
})();
