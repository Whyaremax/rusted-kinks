// SPDX-License-Identifier: MPL-2.0
// Compatibility surface for the game's display objects. No Pixi runtime or WebGL context.
(()=>{
'use strict';

const outputScale=kd11Output.mode==='desktop'?2:1;
const diag=window.KDNative={errors:[],misses:[],filters:{},stats:{},quiet:0,workerUploads:0,workerFallbacks:0,skipped:0,stage:0,ms:0,bytes:0};
diag.power=kd11Output.mode;
diag.rest=diag.deepRest=diag.hiddenSkips=diag.updates=diag.updateMs=0;
// Wait for sustained *identical* frames, never just a stationary player.
// Only Deep also paces updates. A mod can explicitly wake the screen
// after direct display-list edits, otherwise the next probe will see them.
let activity=0;
function wakeScreen(){activity++}
diag.wake=wakeScreen;
if(kd11Output.idleFrames){
 for(const event of ['pointermove','pointerdown','pointerup','pointercancel','wheel','keydown','keyup','input','blur','touchstart','touchmove','touchend','touchcancel','gamepadconnected','gamepaddisconnected'])
  addEventListener(event,wakeScreen,{capture:true,passive:true});
}
const error=e=>{if(diag.errors.length<8)diag.errors.push(String(e?.stack||e).slice(0,750));};
addEventListener('error',e=>error(e.error||e.message));addEventListener('unhandledrejection',e=>error(e.reason));
const textures=Object.create(null),bases=Object.create(null),cache=new Map(),loads=new Map(),aliases=new Map();
let uid=1,release=[],uploads=new Set(),active=new Set(),clock=0;
// A frame-count timeout alone holds the loading screen for four minutes
// at 15 FPS. Drop only GPU copies with a complete image still available.
// Keep render targets, packed pages and dynamic canvases on their own paths.
const coldImages=new WeakMap();
let nextTrim=0;
function trimImages(now){
 if(now<nextTrim||typeof KinkyDungeonState==='undefined'||KinkyDungeonState!=='Game')return;
 nextTrim=now+500;
 for(const b of active){
  if(b.framebuffer||b.destroyed||!b.sent||!b.valid||b.dirty||b.realWidth*b.realHeight<262144)continue;
  if(rawImages.has(b))continue;
  const src=b.resource?.source;
  if(!(src instanceof HTMLImageElement)||!src.complete||!src.naturalWidth||!src.naturalHeight)continue;
  const prior=coldImages.get(b);
  if(!prior||prior.frame!==b.used){
   coldImages.set(b,{frame:b.used,time:now,cooldown:prior?.cooldown||0});continue;
  }
  const title=/\/(?:app\/Logo|Backgrounds\/(?:Logo|BrickWall))\.png$/i.test(b.resource.src);
  if(now-prior.time<(title?3500:10000)||now<prior.cooldown||clock-b.used<45)continue;
  b.dispose();prior.cooldown=now+60000;
  diag.coldBytes=(diag.coldBytes||0)+4*b.realWidth*b.realHeight;
  break;
 }
}
const absolute=x=>new URL(x,document.baseURI).href;
const color=x=>typeof x==='number'?x:parseInt(String(x||'0').replace('#',''),16)||0;
const css=x=>'#'+(color(x)&0xffffff).toString(16).padStart(6,'0');
class Point{
 constructor(x=0,y=0){this.set(x,y)}
 set(x=0,y=x){this.x=x;this.y=y;return this}
 copyFrom(p){return this.set(p.x,p.y)}
 clone(){return new Point(this.x,this.y)}
}
class Rectangle{
 constructor(x=0,y=0,width=0,height=0){Object.assign(this,{x,y,width,height})}
 clone(){return new Rectangle(this.x,this.y,this.width,this.height)}
 intersects(b){return b.x<this.right&&b.y<this.bottom&&b.right>this.x&&b.bottom>this.y}
 get right(){return this.x+this.width}get bottom(){return this.y+this.height}
}
class Matrix{
 constructor(a=1,b=0,c=0,d=1,tx=0,ty=0){this.set(a,b,c,d,tx,ty)}
 set(a,b,c,d,tx,ty){this.a=a;this.b=b;this.c=c;this.d=d;this.tx=tx;this.ty=ty;return this}
 identity(){return this.set(1,0,0,1,0,0)}
 copyFrom(m){return this.set(m.a,m.b,m.c,m.d,m.tx,m.ty)}
 clone(){return new Matrix().copyFrom(this)}
 translate(x,y){this.tx+=x;this.ty+=y;return this}
 scale(x,y){return this.set(this.a*x,this.b*y,this.c*x,this.d*y,this.tx*x,this.ty*y)}
 rotate(r){const c=Math.cos(r),s=Math.sin(r);return this.prepend(new Matrix(c,s,-s,c))}
 product(p,q){
  return this.set(p.a*q.a+p.c*q.b,p.b*q.a+p.d*q.b,p.a*q.c+p.c*q.d,p.b*q.c+p.d*q.d,
   p.a*q.tx+p.c*q.ty+p.tx,p.b*q.tx+p.d*q.ty+p.ty);
 }
 prepend(m){return this.product(m,this)}
 append(m){return this.product(this,m)}
 invert(){
  const {a,b,c,d,tx,ty}=this,k=1/(a*d-b*c);
  return this.set(d*k,-b*k,-c*k,a*k,(c*ty-d*tx)*k,(b*tx-a*ty)*k);
 }
 apply(p,out=new Point()){
  const x=p.x,y=p.y;
  out.x=this.a*x+this.c*y+this.tx;out.y=this.b*x+this.d*y+this.ty;return out;
 }
 applyInverse(p,out){return this.clone().invert().apply(p,out)}
}
class BaseTexture{
 static defaultOptions={scaleMode:1};
 constructor(source,opts={}){
  this.id=this.uid=uid++;this.resolution=opts.resolution||1;this.scaleMode=opts.scaleMode??BaseTexture.defaultOptions.scaleMode;
  this.resource={source,src:source?.src||''};this.framebuffer=opts.target?{}:null;
  this._glTextures={};this.textureCacheIds=[];this.setSize(opts.width??(source?.width||0)/this.resolution,opts.height??(source?.height||0)/this.resolution);
 }
 setSize(w,h){
  if(this.mips)dropMips(this);
  if(this.rkLightBounds)this.rkLightBounds=null;
  this.width=w;this.height=h;this.realWidth=Math.max(1,Math.round(w*this.resolution));this.realHeight=Math.max(1,Math.round(h*this.resolution));this.valid=w>0&&h>0;
 }
 update(){
  if(this.mips)dropMips(this);
  if(this.rkLightBounds)this.rkLightBounds=null;
  this.dirty=true;this.revision=(this.revision||0)+1;wakeScreen();
 }
 dispose(){
  if(this.mips)dropMips(this);
  if(this.sent){
   if(this.mipLevel)mipStats.residentBytes-=4*this.realWidth*this.realHeight;
   release.push(this.id);active.delete(this);this.sent=false;
  }
 }
 destroy(){if(this.labelKey)retireLabel(this);this.dispose();this.destroyed=true;this.valid=false;this.resource.source=null}
}
class Texture{
 constructor(base,frame,orig,trim,rotate=0){
  this.baseTexture=base;this.frame=frame||new Rectangle(0,0,base.width,base.height);
  this.orig=orig||this.frame;this.trim=trim;this.rotate=rotate;this.textureCacheIds=[];
  this.defaultAnchor=new Point();
 }
 get resolution(){return this.baseTexture.resolution}
 get width(){return this.orig?.width||0}get height(){return this.orig?.height||0}get valid(){return this.baseTexture.valid&&!this.destroyed}
 destroy(full){
  this.slice?.baseTexture.destroy();if(full)this.baseTexture.destroy();
  // KD checks texture.orig to distinguish an expired mask from a live one.
  this.orig=this.trim=null;this.destroyed=true;
 }
 update(){this.baseTexture.update()}
 static from(x,opts={}){
  if(x instanceof Texture)return x;
  if(x instanceof BaseTexture)return new Texture(x);
  if(typeof x!=='string')return x?new Texture(new BaseTexture(x,opts)):Texture.EMPTY;
  if(textures[x]&&!textures[x].destroyed&&!textures[x].baseTexture.destroyed)return textures[x];
  const img=new Image(),base=new BaseTexture(img,opts),t=new Texture(base);
  const url=aliases.get(x)||x;
  t.rkLoading=true;
  t.ready=loadImage(img,url).then(()=>{
   if(t.destroyed||base.destroyed)return t;
   base.setSize(img.naturalWidth/base.resolution,img.naturalHeight/base.resolution);t.orig=t.frame=new Rectangle(0,0,base.width,base.height);return t;
  }).catch(()=>{if(diag.misses.length<20)diag.misses.push(x.slice(-120));return t})
   .finally(()=>{t.rkLoading=false;wakeScreen()});
  base.resource.src=img.src;cacheTexture(x,t);return t;
 }
 static async fromURL(x,opts){const t=Texture.from(x,opts);await t.ready;return t}
}
function cacheTexture(key,t){
 textures[key]=t;cache.set(key,t);t.textureCacheIds.push(key);
 if(t.baseTexture.resource.src)bases[t.baseTexture.resource.src]=t.baseTexture;
}
Texture.addToCache=(t,key)=>cacheTexture(key,t);
class Spritesheet{
 constructor(base,data){this.baseTexture=base;this.data=data;this.textures=Object.create(null);this.linkedSheets=[]}
 async parse(){
  const b=this.baseTexture,r=Number(this.data.meta?.scale)||1;
  b.resolution=r;b.setSize(b.realWidth/r,b.realHeight/r);
  const rect=f=>new Rectangle((f.x||0)/r,(f.y||0)/r,f.w/r,f.h/r);
  for(const [key,f] of Object.entries(this.data.frames)){
   const frame=rect(f.frame);
   if(f.rotated)[frame.width,frame.height]=[frame.height,frame.width];
   const t=new Texture(b,frame,rect(f.sourceSize||f.frame),f.trimmed?rect(f.spriteSourceSize):null,f.rotated?2:0);
   this.textures[key]=t;cacheTexture(key,t);
  }
  return this.textures;
 }
}
class RenderTexture extends Texture{
 static create(opts={}){
  // Pixi BaseRenderTexture falls back to a transparent 100px target for
  // empty atlas frames. Some built-in displacement masks are 0 by 0.
  return new RenderTexture(new BaseTexture(null,{...opts,target:true,width:opts.width||100,height:opts.height||100}));
 }
 resize(w,h){
  const b=this.baseTexture;
  if(b.width!==w||b.height!==h){recorded.delete(b);flatTargets.delete(b);b.planeCrop=null}
  b.setSize(w,h);this.orig=this.frame=new Rectangle(0,0,w,h);
 }
}
function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
const dot=canvas(1,1),dc=dot.getContext('2d');dc.fillStyle='white';dc.fillRect(0,0,1,1);
Texture.WHITE=Texture.from(dot);Texture.EMPTY=Texture.from(canvas(1,1));
function loadImage(img,url){
 return new Promise((resolve,reject)=>{
  if(String(url).startsWith('rkasset:'))img.crossOrigin='anonymous';
  img.onload=()=>{wakeScreen();resolve(img)};img.onerror=()=>reject(Error('Could not load '+url));img.src=url;
 });
}
async function atlas(url,scaleMode,linked=false){
 const res=await fetch(url);if(!res.ok)throw Error('Missing atlas '+url);
 const a=await res.json();
 if(!a?.frames||!a.meta?.image)return a;
 const dir=absolute(url),img=new Image();const loading=loadImage(img,new URL(a.meta.image,dir).href);
 const siblings=linked?[]:(a.meta.related_multi_packs||[]).map(n=>atlas(new URL(n,dir).href,scaleMode,true));
 await loading;
 const r=Number(a.meta.scale)||1,base=new BaseTexture(img,{resolution:r,scaleMode});
 base.gameAtlas=r===1&&base.width===2048&&base.height===2048&&/\/TextureAtlas\/game_\d+\.(webp|png)$/i.test(img.src);
 const sheet=new Spritesheet(base,a);await sheet.parse();
 sheet.linkedSheets=await Promise.all(siblings);return sheet;
}
const assetName=key=>typeof key==='string'?key:key?.src;
const assetNames=k=>Array.isArray(k)?k:[k];
const resolver={
 add(keys,value){
  const url=assetName(Array.isArray(value)?value[0]:value);
  if(typeof url==='string')for(const key of assetNames(keys))aliases.set(key,url);
 },
 hasKey:key=>aliases.has(key),
 resolve:key=>({src:aliases.get(key)||key}),
 resolveUrl:key=>aliases.get(key)||key
};
const Assets={cache,init:async()=>{},resolver,add:resolver.add,
 get(key){
  if(Array.isArray(key))return Object.fromEntries(key.map(k=>[k,this.get(k)]));
  return cache.get(key)??cache.get(resolver.resolveUrl(key));
 },
 async load(request,progress){
  if(Array.isArray(request)){
   let done=0;
   return Object.fromEntries(await Promise.all(request.map(async item=>{
    const result=await this.load(item);
    progress?.(++done/request.length);
    return [assetName(item),result];
   })));
  }
  const key=assetName(request);
  if(!key||typeof key!=='string')throw TypeError('Expected an asset URL or {src}');
  const url=resolver.resolveUrl(key);
  if(request.alias)resolver.add(request.alias,url);
  let task=loads.get(url);
  if(!task){
   task=/\.json(?:$|[?#])/i.test(url)?atlas(url,BaseTexture.defaultOptions.scaleMode):Texture.fromURL(url,request.data);
   loads.set(url,task);
  }
  let value;
  try{value=await task}catch(e){if(loads.get(url)===task)loads.delete(url);throw e}
  if(loads.get(url)===task){
   cache.set(url,value);
   cache.set(key,value);
   if(request.alias)for(const alias of assetNames(request.alias))cache.set(alias,value);
  }
  progress?.(1);
  return value;
 },
 async unload(key){
  if(Array.isArray(key))return Promise.all(key.map(k=>this.unload(k)));
  key=assetName(key);
  const url=resolver.resolveUrl(key),a=cache.get(key)??cache.get(url);
  loads.delete(url);cache.delete(key);cache.delete(url);
  if(a===undefined)return;
  for(const [alias,src] of aliases)if(src===url&&cache.get(alias)===a)cache.delete(alias);
  if(a instanceof Texture){
   for(const id of a.textureCacheIds)if(textures[id]===a)delete textures[id];
   if(bases[url]===a.baseTexture)delete bases[url];
   a.destroy(true);
  }
  if(a instanceof Spritesheet)for(const sheet of [a,...a.linkedSheets]){
   for(const [k,t] of Object.entries(sheet.textures))if(textures[k]===t){delete textures[k];cache.delete(k);t.destroy()}
   delete bases[sheet.baseTexture.resource.src];sheet.baseTexture.destroy();
  }
 }
};
const identity=new Matrix();
class Container{
 constructor(){
  this.children=[];this.parent=null;this.scale=new Point(1,1);this.position=new Point();this.pivot=new Point();this.skew=new Point();
  this.visible=this.renderable=true;this.alpha=this.worldAlpha=1;this.rotation=this._z=0;this.tint=0xffffff;this.blendMode=0;
  this.worldTransform=new Matrix();
  this.transform={worldTransform:this.worldTransform,position:this.position,scale:this.scale,pivot:this.pivot,skew:this.skew,
   localTransform:new Matrix(),updateLocalTransform:()=>this.matrix(identity,this.transform.localTransform)};
 }
 get x(){return this.position.x}set x(x){this.position.x=x}
 get y(){return this.position.y}set y(y){this.position.y=y}
 get angle(){return this.rotation*180/Math.PI}set angle(a){this.rotation=a*Math.PI/180}
 get zIndex(){return this._z}set zIndex(z){if(this._z!==z){this._z=z;if(this.parent)this.parent.sortDirty=true}}
 get mask(){return this._mask}set mask(m){if(this._mask)this._mask.isMask=false;this._mask=m;if(m)m.isMask=true}
 setTransform(x=0,y=0,sx=1,sy=1,r=0,kx=0,ky=0,px=0,py=0){this.position.set(x,y);this.scale.set(sx,sy);this.rotation=r;this.skew.set(kx,ky);this.pivot.set(px,py);return this}
 addChild(...items){for(const c of items){c.removeFromParent();c.parent=this;this.children.push(c);this.sortDirty=true}return items[0]}
 addChildAt(c,i){c.removeFromParent();this.children.splice(i,0,c);c.parent=this;this.sortDirty=true;return c}
 removeChild(...items){for(const c of items){const i=this.children.indexOf(c);if(i>=0){this.children.splice(i,1);c.parent=null}}return items[0]}
 removeChildren(i=0,j=this.children.length){const a=this.children.splice(i,j-i);for(const c of a)c.parent=null;return a}
 removeFromParent(){this.parent?.removeChild(this)}
 sortChildren(){this.children.sort((a,b)=>a.zIndex-b.zIndex);this.sortDirty=false}
 getGlobalPosition(out=new Point()){
  return (this.parent?.updateTransform()||identity).apply(this.position,out);
 }
 updateTransform(){return this.matrix(this.parent?.updateTransform()||identity)}
 toGlobal(p,out){return this.updateTransform().apply(p,out)}
 toLocal(p,from,out){return this.updateTransform().applyInverse(from?from.toGlobal(p):p,out)}
 getChildAt(i){return this.children[i]}
 removeChildAt(i){return this.removeChild(this.children[i])}
 swapChildren(a,b){
  const i=this.getChildIndex(a),j=this.getChildIndex(b);
  if(i<0||j<0)throw Error('Not a child');
  this.children[i]=b;this.children[j]=a;
 }
 getChildIndex(c){return this.children.indexOf(c)}
 setChildIndex(c,i){this.addChildAt(c,i)}
 getChildByName(k){return this.children.find(c=>c.name===k)}
 destroy(o){this.removeFromParent();this.destroyed=true;for(const c of this.removeChildren())if(o===true||o?.children)c.destroy(o)}
 matrix(p,out=this.worldTransform){
  if(this.rotation===0&&!this.skew.x&&!this.skew.y&&!p.b&&!p.c){
   const a=this.scale.x*p.a,d=this.scale.y*p.d;
   return out.set(a,0,0,d,p.tx+p.a*this.x-a*this.pivot.x,p.ty+p.d*this.y-d*this.pivot.y);
  }
  const co=Math.cos(this.rotation+this.skew.y),si=Math.sin(this.rotation+this.skew.y);
  const cosY=Math.cos(this.rotation-this.skew.x),sinY=Math.sin(this.rotation-this.skew.x);
  const a=this.scale.x*(p.a*co+p.c*si),b=this.scale.x*(p.b*co+p.d*si);
  const c=this.scale.y*(p.c*cosY-p.a*sinY),d=this.scale.y*(p.d*cosY-p.b*sinY);
  return out.set(a,b,c,d,p.tx+p.a*this.x+p.c*this.y-a*this.pivot.x-c*this.pivot.y,p.ty+p.b*this.x+p.d*this.y-b*this.pivot.x-d*this.pivot.y);
 }
 getLocalBounds(){
  let x=Infinity,y=Infinity,r=-Infinity,b=-Infinity;
  for(const c of this.children)if(c.visible){x=Math.min(x,c.x);y=Math.min(y,c.y);r=Math.max(r,c.x+c.width);b=Math.max(b,c.y+c.height)}
  return x===Infinity?new Rectangle():new Rectangle(x,y,r-x,b-y);
 }
 getBounds(skipUpdate=false){
  const b=this.getLocalBounds(),m=skipUpdate?this.worldTransform:this.updateTransform();
  const x=m.a*b.x+m.c*b.y+m.tx,y=m.b*b.x+m.d*b.y+m.ty;
  const u=m.a*b.width,v=m.b*b.width,w=m.c*b.height,h=m.d*b.height;
  return new Rectangle(x+Math.min(0,u)+Math.min(0,w),y+Math.min(0,v)+Math.min(0,h),
   Math.abs(u)+Math.abs(w),Math.abs(v)+Math.abs(h));
 }
 get width(){return this.getLocalBounds().width*Math.abs(this.scale.x)}
 set width(w){const n=this.getLocalBounds().width;if(n)this.scale.x=w/n}
 get height(){return this.getLocalBounds().height*Math.abs(this.scale.y)}
 set height(h){const n=this.getLocalBounds().height;if(n)this.scale.y=h/n}
}
class Sprite extends Container{
 constructor(t=Texture.EMPTY){super();this.anchor=new Point();this.texture=t||Texture.EMPTY}
 static from(t,o){return new Sprite(Texture.from(t,o))}
 get texture(){return this._texture}set texture(t){this._texture=t||Texture.EMPTY}
 getLocalBounds(){return new Rectangle(-this.anchor.x*this.texture.width,-this.anchor.y*this.texture.height,this.texture.width,this.texture.height)}
 get width(){return Math.abs(this.scale.x)*this.texture.width}
 set width(w){if(this.texture.width)this.scale.x=w/this.texture.width}
 get height(){return Math.abs(this.scale.y)*this.texture.height}
 set height(h){if(this.texture.height)this.scale.y=h/this.texture.height}
}
class PlaneBuffer{
 constructor(){this._updateID=0}
 update(data){if(data)this.data=data;this._updateID++}
}
class PlaneGeometry{
 constructor(width,height,segWidth,segHeight){
  Object.assign(this,{width,height,segWidth,segHeight});
  this.buffers=[new PlaneBuffer(),new PlaneBuffer()];
  this.build();
 }
 getBuffer(name){return this.buffers[name==='aTextureCoord'?1:0]}
 build(){
  const n=this.segWidth,m=this.segHeight;
  if(!Number.isInteger(n)||!Number.isInteger(m)||n<2||m<2||n*m>1048576)throw RangeError('Invalid plane grid');
  const xy=new Float32Array(n*m*2),uv=new Float32Array(xy.length);
  for(let y=0,k=0;y<m;y++)for(let x=0;x<n;x++){
   uv[k]=x/(n-1);xy[k++]=this.width*x/(n-1);
   uv[k]=y/(m-1);xy[k++]=this.height*y/(m-1);
  }
  this.buffers[0].update(xy);this.buffers[1].update(uv);
  this.gridUV=this.buffers[1]._updateID;
  wakeScreen();
 }
}
class SimplePlane extends Sprite{
 constructor(t,n=10,m=10){
  super(t);this.geometry=new PlaneGeometry(t.width,t.height,n,m);
  this.material={texture:t};
 }
 get n(){return this.geometry.segWidth}
 get m(){return this.geometry.segHeight}
}

class Graphics extends Container{
 constructor(){super();this.clear()}
 clear(){this.shapes=[];this.hasPolygons=false;this.stroke=this.fill=null;this.bounds=null;return this}
 beginFill(color=0,alpha=1){this.fill={color,alpha};return this}
 endFill(){this.fill=null;return this}
 lineStyle(width=0,color=0,alpha=1){this.stroke=typeof width==='object'?width:{width,color,alpha};return this}
 rect(x,y,w,h,f,rot=0,corners){
  if(!f||!w||!h)return this;
  // Fog of war is drawn one cell at a time. Adjacent axis-aligned opaque
  // cells in a row have exactly the same exterior edges as a single fill.
  const last=this.shapes[this.shapes.length-1],tint=f.color??0,alpha=f.alpha??1;
  if(last&&!corners&&!last.corners&&rot===0&&last.rot===0&&alpha===1&&last.alpha===1&&last.tint===tint&&
     last.y===y&&last.h===h&&last.w>0&&w>0&&last.x+last.w===x&&Number.isSafeInteger(x)&&
     Number.isSafeInteger(w)&&Number.isSafeInteger(last.x))last.w+=w;
  else this.shapes.push({x,y,w,h,tint,alpha,rot,corners});
  if(!this.bounds)this.bounds=new Rectangle(x,y,w,h);
  else{const b=this.bounds,r=Math.max(x+w,b.right),bot=Math.max(y+h,b.bottom);
   b.x=Math.min(x,b.x);b.y=Math.min(y,b.y);b.width=r-b.x;b.height=bot-b.y}
  return this;
 }
 drawRect(x,y,w,h){
  this.rect(x,y,w,h,this.fill);
  const l=this.stroke?.width;if(l){this.rect(x,y,w,l,this.stroke);this.rect(x,y+h-l,w,l,this.stroke);this.rect(x,y+l,l,h-2*l,this.stroke);this.rect(x+w-l,y+l,l,h-2*l,this.stroke)}
  return this;
 }
 drawRoundedRect(x,y,w,h,r=20){
  r=Math.min(r,w/2,h/2);
  if(!(r>0))return this.drawRect(x,y,w,h);
  const points=[];
  for(let i=0;i<4;i++)for(let j=0;j<=5;j++){
   const a=(i+j/5)*Math.PI/2;
   points.push(x+(i===0||i===3?w-r:r)+r*Math.cos(a),y+(i<2?h-r:r)+r*Math.sin(a));
  }
  return this.drawPolygon(points);
 }
 drawPolygon(points,...rest){
  if(typeof points==='number')points=[points,...rest];
  else points=points.points||points;
  if(typeof points[0]==='object')points=points.flatMap(p=>[p.x,p.y]);
  const n=points.length;
  if(n<4||n%2)return this;
  // Split a simple polygon at vertex heights. Each pair of intersections
  // bounds a trapezoid the ordinary native quad pipeline can draw.
  if(this.fill&&n>=6){
   const levels=new Set(),edges=[];
   for(let j=n-2,i=0;i<n;j=i,i+=2){
    const x=points[j],y=points[j+1],u=points[i],v=points[i+1];
    levels.add(y);
    if(v!==y)edges.push({lo:Math.min(y,v),hi:Math.max(y,v),x,y,k:(u-x)/(v-y)});
   }
   const rows=[...levels].sort((a,b)=>a-b);
   for(let i=1;i<rows.length;i++){
    const y=rows[i-1],v=rows[i],at=[];
    for(const e of edges)if(e.lo<=y&&e.hi>=v)
     at.push([e.x+(y-e.y)*e.k,e.x+(v-e.y)*e.k]);
    at.sort((a,b)=>(a[0]+a[1])-(b[0]+b[1]));
    for(let j=1;j<at.length;j+=2){
     const [x,u]=at[j-1],[r,s]=at[j],l=Math.min(x,u),w=Math.max(r,s)-l;
     if(!(w>0))continue;
     this.rect(l,y,w,v-y,this.fill,0,[x,y,r,y,u,v,s,v]);this.hasPolygons=true;
    }
   }
  }
  if(this.stroke?.width){
   this.moveTo(points[0],points[1]);
   for(let i=2;i<n;i+=2)this.lineTo(points[i],points[i+1]);
   this.lineTo(points[0],points[1]);
  }
  return this;
 }
 moveTo(x,y){this.sx=x;this.sy=y;return this}
 lineTo(x,y){
  const dx=x-this.sx,dy=y-this.sy,r=Math.atan2(dy,dx),w=this.stroke?.width||1;
  this.rect(this.sx+w/2*Math.sin(r),this.sy-w/2*Math.cos(r),Math.hypot(dx,dy),w,this.stroke,r);
  return this.moveTo(x,y);
 }
 arc(x,y,r,start,end,ccw=false){
  if(ccw&&end>start)end-=Math.PI*2;if(!ccw&&end<start)end+=Math.PI*2;
  for(let i=0;i<=48;i++){const a=start+(end-start)*i/48;this[i?'lineTo':'moveTo'](x+r*Math.cos(a),y+r*Math.sin(a))}
  return this;
 }
 bezierCurveTo(x1,y1,x2,y2,x3,y3){
  const x=this.sx,y=this.sy;
  for(let i=1;i<=16;i++){const t=i/16,q=1-t;this.lineTo(q*q*q*x+3*q*q*t*x1+3*q*t*t*x2+t*t*t*x3,q*q*q*y+3*q*q*t*y1+3*q*t*t*y2+t*t*t*y3)}
  return this;
 }
 drawEllipse(x,y,w,h){
  if(this.fill){const n=Math.min(48,Math.ceil(h*2)),dy=2*h/n;
   for(let i=0;i<n;i++){const d=w*Math.sqrt(1-((i+.5)*2/n-1)**2);this.rect(x-d,y-h+i*dy,d*2,dy,this.fill)}}
  if(this.stroke)for(let i=0;i<=48;i++){const rad=i*Math.PI/24;this[i?'lineTo':'moveTo'](x+w*Math.cos(rad),y+h*Math.sin(rad))}
  return this;
 }
 drawCircle(x,y,r){
  if(this.fill){const size=Math.min(96,Math.ceil(r*2)),dy=2*r/size;
   for(let i=0;i<size;i++){const h=dy*(i+.5)-r,w=Math.sqrt(Math.max(0,r*r-h*h));this.rect(x-w,y-r+i*dy,w*2,dy,this.fill)}}
  if(this.stroke)this.arc(x,y,r,0,Math.PI*2);
  return this;
 }
 getLocalBounds(){return this.bounds||super.getLocalBounds()}
}
const measure=canvas(1,1).getContext('2d');
class TextStyle{constructor(v){Object.assign(this,v)}}
function metrics(value,s){
 const size=parseFloat(s.fontSize)||20,font=(s.fontWeight||'normal')+' '+size+'px '+(s.fontFamily||'Arial');
 measure.font=font;
 const lines=[];
 for(const line of String(value).split('\n')){
  if(!s.wordWrap||!s.wordWrapWidth){lines.push(line);continue}
  let current='';
  for(const word of line.split(s.breakWords?'':/(\s+)/)){
   if(current&&measure.measureText(current+word).width>s.wordWrapWidth){lines.push(current.trimEnd());current=word.trimStart()}
   else current+=word;
  }
  lines.push(current);
 }
 const widths=lines.map(v=>measure.measureText(v).width),lh=s.lineHeight||Math.ceil(size*1.16),pad=s.strokeThickness||0;
 return {width:Math.max(1,Math.ceil(Math.max(0,...widths)+pad)),height:Math.ceil(lh*lines.length+pad),font,lines,lineHeight:lh,lineWidths:widths};
}
// KD recreates floating labels as they move. Transfer the canvas and its
// resident texture only after the old label is destroyed. Live sprites never
// share a writable canvas. Release old entries through the normal command FIFO.
const labels=new Map();
let labelBytes=0;
function trimLabels(all=false){
 for(const [key,v] of labels){
  if(!all&&labels.size<=32&&labelBytes<=1048576&&clock-v.frame<=12)break;
  labels.delete(key);labelBytes-=v.size;release.push(v.id);
 }
}
for(const event of ['loading','loadingdone','loadingerror'])
 document.fonts?.addEventListener?.(event,()=>trimLabels(true));
function retireLabel(b){
 if(!b.sent||b.dirty||b.revision||!b.labelKey||labels.has(b.labelKey)||uploads.has(b)||
    b.resource.source?.width!==b.realWidth||b.resource.source.height!==b.realHeight)return;
 const size=b.realWidth*b.realHeight*4;
 if(size>262144)return;
 labels.set(b.labelKey,{id:b.id,canvas:b.resource.source,frame:clock,size});
 labelBytes+=size;b.sent=false;active.delete(b);trimLabels();
}
function reuseLabel(key){
 const v=labels.get(key);
 if(!v)return;
 labels.delete(key);labelBytes-=v.size;
 const t=Texture.from(v.canvas,{resolution:2,scaleMode:1}),b=t.baseTexture;
 b.id=b.uid=v.id;b.sent=true;b.used=clock;b.labelKey=key;active.add(b);
 diag.labelHits=(diag.labelHits||0)+1;
 return t;
}
class Text extends Sprite{
 constructor(text,style={}){super();this.style=style;this.text=text}
 set text(v){
  if(this.value===v)return;
  this.value=v;const s=this.style,b=metrics(v,s),scale=2;
  const key=b.width*b.height<=16384&&document.fonts?.status!=='loading'?
   JSON.stringify([b.font,b.width,b.height,b.lines,b.lineWidths,b.lineHeight,s.strokeThickness||0,
    s.align,css(s.fill??0),css(s.stroke)]):null;
  if(this.texture!==Texture.EMPTY)this.texture.destroy(true);
  const prior=key&&reuseLabel(key);
  if(prior){this.texture=prior;return}
  const c=canvas(Math.min(8192,b.width*scale),Math.min(4096,b.height*scale)),g=c.getContext('2d',{willReadFrequently:true});
  g.scale(scale,scale);g.font=b.font;g.textBaseline='middle';g.fillStyle=css(s.fill??0);g.strokeStyle=css(s.stroke);g.lineJoin='round';g.lineWidth=s.strokeThickness||1;
  for(let i=0;i<b.lines.length;i++){
   const x=s.align==='center'?(b.width-b.lineWidths[i])/2:s.align==='right'?b.width-b.lineWidths[i]-(s.strokeThickness||0)/2:(s.strokeThickness||0)/2;
   const y=(b.height-b.lines.length*b.lineHeight)/2+(i+.5)*b.lineHeight;
   if(s.strokeThickness)g.strokeText(b.lines[i],x,y);g.fillText(b.lines[i],x,y);
  }
  this.texture=Texture.from(c,{resolution:scale,scaleMode:1});
  this.texture.baseTexture.labelKey=key;
 }
 get text(){return this.value}
 destroy(o){if(!this.destroyed)this.texture.destroy(true);super.destroy(o)}
}
class Filter{
 constructor(vertex,fragment,uniforms={}){this.vertex=vertex;this.fragment=fragment;this.uniforms=uniforms;this.uniformGroup={uniforms};this.enabled=true;this.padding=0}
 destroy(){this.destroyed=true}
}
class OutlineFilter extends Filter{constructor(thickness,color,quality,alpha){super();Object.assign(this,{thickness,color,quality,alpha})}}
class AdjustmentFilter extends Filter{constructor(opts){super();Object.assign(this,opts)}}
const baseFX={hue:0,sat:1,bright:1,contrast:1,gamma:1,r:1,g:1,b:1,alpha:1};
function effects(list,parent){
 if(!list?.length)return parent;
 const fx={...parent};
 for(const f of list){
  if(!f||f.enabled===false)continue;
  const name=f.constructor.name;
  diag.filters[name]=(diag.filters[name]||0)+1;
  if(name==='HSLFilter'){
   fx.hue+=f.uniforms.uHue||0;fx.sat*=f.saturation>0?1/(1.001-f.saturation):1+(f.saturation||0);fx.bright*=f.lightness??1;fx.contrast*=f.contrast??1;fx.alpha*=f.alpha??1;
  }else if(name==='AdjustmentFilter'){
   fx.sat*=f.saturation??1;fx.bright*=f.brightness??1;fx.contrast*=f.contrast??1;fx.gamma*=f.gamma??1;
   fx.r*=f.red??1;fx.g*=f.green??1;fx.b*=f.blue??1;fx.alpha*=f.alpha??1;
  }else if(f.uniforms?.gamma)fx.gamma*=f.uniforms.gamma[0]||1;
 }
 return fx;
}
// A stream contains target binds, compact instanced quads, releases and a final present.
// Upload buffers are sent separately and in order before a frame referencing them.
const initialWords=65536;
let stream=new Float32Array(initialWords),pos=0,peakWords=0,sampleFrames=0;
function finishStream(){
 // encode() owns a copy. Only resize between frames, after offscreen passes
 // and the screen have both finished using the shared command buffer.
 peakWords=Math.max(peakWords,pos);pos=0;
 if(++sampleFrames<120)return;
 if(stream.length>initialWords&&peakWords*4<stream.length)
  stream=new Float32Array(Math.max(initialWords,peakWords*2));
 peakWords=sampleFrames=0;
}
function reserve(n){if(pos+n>stream.length){const s=new Float32Array(Math.max(stream.length*2,pos+n));s.set(stream);stream=s}}
function bind(b,w,h,clear){
 reserve(7);stream[pos++]=3;stream[pos++]=b?.id||0;stream[pos++]=w;stream[pos++]=h;
 stream[pos++]=b?.realWidth||0;stream[pos++]=b?.realHeight||0;stream[pos++]=+clear;
 if(b){dirty.add(b.id);b.sent=true;active.add(b);b.used=clock}
}
// Reuse the previous command stream by submission slot. Hold only numbers,
// never sprites or textures. A mod can change any public property directly,
// so sort, cull, apply transforms and check texture residency on every visit.
// Cycles through the screen and map use independent sets of keys.
// Keep full precision for inputs to corner and colour calculations. UVs
// and clips go directly to the GPU, so the prior float32 values suffice.
const scenes=new WeakMap(),keySize=8;
// Flag 1 has ordinary transformed keys. Flags 2 and up reused their slot
// this frame. A shape run replaces those keys with untransformed inputs.
const reused=2,runHead=3,runBody=4;
let scene;
function beginSceneCache(renderer,board){
 const last=board?renderer.lastBoard:renderer.last;
 const offset=board?7:0;
 if(!last||diag.noSceneCache||diag.forceFull){
  scenes.delete(renderer);
  scene=null;return;
 }
 let pair=scenes.get(renderer);
 if(!pair){pair={};scenes.set(renderer,pair)}
 const slot=board?'map':'stage',n=(last.length-offset)/34;
 scene=pair[slot];
 // Bound the extra storage under large modded scenes. The remaining quads
 // continue through the ordinary encoder.
 const count=Math.min(n,4096);
 // A transient crowd or menu should not pin thousands of unused keys.
 // Wait for sustained low demand so toggling panels keeps the warm cache.
 if(scene)scene.small=scene.flags.length>=512&&count*4<scene.flags.length?scene.small+1:0;
 if(!scene||scene.flags.length<count||scene.small>=120){
  const size=Math.ceil(count/128)*128;
  scene=pair[slot]={keys:new Float64Array(size*keySize),flags:new Uint8Array(size),cold:0,skip:0,small:0};
 }
 if(scene.skip>0){
  if(!--scene.skip)scene.flags.fill(0);
  scene=null;return;
 }
 scene.reusedWords=0;
 scene.flags.fill(0,count);
 scene.start=pos;scene.end=pos+count*34;
 reserve(count*34);
 stream.set(last.subarray(offset,offset+count*34),pos);
}
function endSceneCache(){
 const result=scene;scene=null;
 if(result){
  // During camera movement most positions can change every frame.
  // Stop copying and recording until the scene has had a chance to settle.
  const stale=result.reusedWords<(result.end-result.start)/8;
  result.cold=stale?result.cold+1:0;
  if(result.cold>=3){result.cold=0;result.skip=12}
 }
 return result;
}
function quad(b,o,m,x,y,w,h,u,v,U,V,tint,alpha,clip,fx,shape=null,light=0,fog=0,rotate=0,corners=null,atlasTexture=null){
 // Keep fractional shape coordinates inside the encoder. Passing the numbers
 // through two JS calls boxed each segment of every arc, even on cache hits.
 if(shape){
  x=shape.x;y=shape.y;w=shape.w;h=shape.h;tint=shape.tint;alpha*=shape.alpha;
 }
 if(!b.valid||!w||!h||alpha<=0)return;
 let ax=m.a*x+m.c*y+m.tx,ay=m.b*x+m.d*y+m.ty;
 let bx=m.a*w,by=m.b*w,cx=m.c*h,cy=m.d*h;
 if(shape&&shape.rot){
  const rot=shape.rot;
  const co=Math.cos(rot),si=Math.sin(rot);
  bx=(m.a*co+m.c*si)*w;by=(m.b*co+m.d*si)*w;cx=(m.c*co-m.a*si)*h;cy=(m.d*co-m.b*si)*h;
 }
 if(corners){
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(let j=0;j<8;j+=2){
   const x=corners[j]*m.a+corners[j+1]*m.c+m.tx,y=corners[j]*m.b+corners[j+1]*m.d+m.ty;
   left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);
  }
  if(right<=clip[0]||bottom<=clip[1]||left>=clip[2]||top>=clip[3])return;
 }
 if(!corners&&(ax+Math.max(0,bx)+Math.max(0,cx)<=clip[0]||ay+Math.max(0,by)+Math.max(0,cy)<=clip[1]||
  ax+Math.min(0,bx)+Math.min(0,cx)>=clip[2]||ay+Math.min(0,by)+Math.min(0,cy)>=clip[3]))return;
 if(b.framebuffer&&!b.sent)return;
 if(diag.mipmaps&&b.scaleMode&&!b.framebuffer&&!shape&&!corners&&!rotate&&!light&&!fog&&!u&&!v&&!atlasTexture){
  const mip=selectMip(b,bx,by,cx,cy,U,V);
  if(mip){b=mip;U=V=1}
 }
 const part=atlasTexture&&packedFrame(atlasTexture,b,bx,by,cx,cy);
 if(part){part.page.used=clock;rotate=part.offset}
 else{b.used=clock;if(!b.framebuffer&&(!b.sent||b.dirty))uploads.add(b)}
 if(scene&&pos<scene.end){
  if(!corners&&!light&&!fog&&fx===baseFX&&typeof tint==='number'&&!(o instanceof SimplePlane)){
   const id=part?part.id:b.id;
   const n=(pos-scene.start)/34,i=n*keySize,keys=scene.keys;
   if(scene.flags[n]&&scene.flags[n]<=reused&&stream[pos+1]===id&&stream[pos+2]===((o.blendMode||0)&3)&&
      stream[pos+3]===(b.scaleMode?1:0)&&stream[pos+26]===(b.framebuffer?0:1)&&stream[pos+29]===rotate&&
      keys[i]===ax&&keys[i+1]===ay&&keys[i+2]===bx&&keys[i+3]===by&&keys[i+4]===cx&&keys[i+5]===cy&&
      keys[i+6]===tint&&keys[i+7]===alpha&&
      stream[pos+14]===Math.fround(u)&&stream[pos+15]===Math.fround(v)&&
      stream[pos+16]===Math.fround(U)&&stream[pos+17]===Math.fround(V)&&
      stream[pos+22]===Math.fround(clip[0])&&stream[pos+23]===Math.fround(clip[1])&&
      stream[pos+24]===Math.fround(clip[2])&&stream[pos+25]===Math.fround(clip[3])){
    scene.flags[n]=reused;scene.reusedWords+=34;counts.hits++;pos+=34;return;
   }
   keys[i]=ax;keys[i+1]=ay;keys[i+2]=bx;keys[i+3]=by;keys[i+4]=cx;keys[i+5]=cy;
   keys[i+6]=tint;keys[i+7]=alpha;
   scene.flags[n]=1;counts.misses++;
  }else scene.flags[(pos-scene.start)/34]=0;
 }
 reserve(34);const t=stream;let i=pos;
 t[i++]=4;t[i++]=part?part.id:b.id;t[i++]=(o.blendMode||0)&3;t[i++]=b.scaleMode?1:0;t[i++]=light;t[i++]=fog;
 if(corners){
  for(let j=0;j<8;j+=2){
   t[i++]=corners[j]*m.a+corners[j+1]*m.c+m.tx;
   t[i++]=corners[j]*m.b+corners[j+1]*m.d+m.ty;
  }
 }else{
  t[i++]=ax;t[i++]=ay;t[i++]=ax+bx;t[i++]=ay+by;t[i++]=ax+cx;t[i++]=ay+cy;t[i++]=ax+bx+cx;t[i++]=ay+by+cy;
 }
 t[i++]=u;t[i++]=v;t[i++]=U;t[i++]=V;
 const rgb=color(tint??0xffffff),a=alpha*fx.alpha;
 t[i++]=((rgb>>16)&255)/255*a*fx.r;t[i++]=((rgb>>8)&255)/255*a*fx.g;t[i++]=(rgb&255)/255*a*fx.b;t[i++]=a;
 t[i++]=clip[0];t[i++]=clip[1];t[i++]=clip[2];t[i++]=clip[3];
 t[i++]=b.framebuffer?0:1;t[i++]=light?1:0;t[i++]=fx.gamma;t[i++]=rotate;
 t[i++]=fx.hue;t[i++]=fx.sat;t[i++]=fx.bright;t[i++]=fx.contrast;
 for(let j=pos+6;j<i;j++)if(!Number.isFinite(t[j])){
  if(scene&&pos<scene.end)scene.flags[(pos-scene.start)/34]=0;
  if(!diag.invalid)diag.invalid=[o.name,j-pos-6,String(t[j]),o.constructor.name];return
 }
 pos=i;
}
// Pack small, visible game sprites into 1024px pages. Keep the public atlas
// unchanged for effects, rotated frames, mod assets and arbitrary UV meshes.
// The offset is two biased 12-bit integers in the otherwise unused rotation
// field. Values 0..3 remain reserved for ordinary texture orientation.
const pages=new Set();
function allocateFrame(t,b,f,w,h,pad,left,top){
 let page,row;
 for(const p of pages){
  row=p.rows.find(r=>r.x+w<=1024&&r.h>=h&&r.h<h*1.5);
  if(row){page=p;break}
 }
 if(!row){
  for(const p of pages)if(p.y+h<=1024){page=p;break}
  if(!page){
   page=new BaseTexture(null,{width:1024,height:1024});
   page.rows=[];page.y=0;pages.add(page);
  }
  row={x:0,y:page.y,h};page.y+=h;page.rows.push(row);
 }
 const x=row.x,y=row.y;row.x+=w;
 const dx=x-left,dy=y-top;
 const part={page,x,y,pad,id:page.id,region:[left,top,w,h],resource:b.resource,
  fx:f.x,fy:f.y,fw:f.width,fh:f.height,
  realWidth:w,realHeight:h,offset:4+dx+2048+(dy+2048)*4096,revision:b.revision};
 uploads.add(part);
 return t.packed=part;
}
function packedFrame(t,b,bx,by,cx,cy){
 const f=t.frame,a=t.packed;
 // MSAA evaluates UVs at pixel centers that can lie outside the covered
 // samples. Include that footprint when shrinking or rotating a sprite.
 const det=Math.abs(bx*cy-by*cx);
 if(!det)return null;
 const pad=drawingTarget?1:Math.max(1,Math.ceil(Math.max((Math.abs(cx)+Math.abs(cy))*f.width,
  (Math.abs(bx)+Math.abs(by))*f.height)*.51/(det*outputScale)));
 if(a&&!a.page.destroyed&&a.resource===b.resource&&a.pad>=pad&&
    a.fx===f.x&&a.fy===f.y&&a.fw===f.width&&a.fh===f.height){
  if(a.revision!==b.revision){a.revision=b.revision;uploads.add(a)}
  return a;
 }
 if(f.width<=0||f.height<=0||f.x<0||f.y<0||f.right>2048||f.bottom>2048||
    !Number.isInteger(f.width)||!Number.isInteger(f.height)||!Number.isInteger(f.x)||!Number.isInteger(f.y))return null;
 // At a sheet boundary the original sampler clamps to the last texel.
 // The shader clamps in sheet space, so an outside gutter is unnecessary.
 const left=Math.max(0,f.x-pad),top=Math.max(0,f.y-pad);
 const w=Math.min(2048,f.right+pad)-left,h=Math.min(2048,f.bottom+pad)-top;
 if(w>1024||h>1024)return null;
 return allocateFrame(t,b,f,w,h,pad,left,top);
}
// Keep one GPU texture per requested level, not a full pyramid for every
// sheet. Measure both transformed axes in destination pixels. This keeps a
// thin, stretched sprite sharp and never changes the public Pixi geometry.
const mipStats={hits:0,uploads:0,bytes:0,sourceBytes:0,residentBytes:0};
diag.mipmaps=true;
diag.mipStats=()=>({...mipStats});
// A mod can replace its source between two offscreen draws in one packet.
// Release superseded private textures only after those draws have executed.
function retireImage(b){
 if(!uploads.has(b)){b.dispose();return}
 if(b.mips)dropMips(b);
 b.retired=true;release.push(b.id);
}
function dropMips(b){
 for(const m of b.mips)if(m)retireImage(m);
 b.mips=null;
}
function selectMip(b,bx,by,cx,cy,U,V){
 if(b.exact||b.gameAtlas||b.realWidth*b.realHeight<4096||rawImages.has(b))return;
 const w=b.region?.[2]??b.realWidth,h=b.region?.[3]??b.realHeight;
 if(Math.abs(U*b.realWidth-w)>.001||Math.abs(V*b.realHeight-h)>.001)return;
 const res=drawingTarget?drawingTarget.resolution:outputScale;
 const ratio=Math.max((bx*bx+by*by)/(w*w),(cx*cx+cy*cy)/(h*h))*res*res;
 if(!(ratio>0&&ratio<=.25))return;
 const s=b.resource.source;
 if(typeof HTMLImageElement==='undefined'||!(s instanceof HTMLImageElement)||!s.complete||
    !s.naturalWidth||!s.naturalHeight||/displacement|\.gif(?:[?#]|$)/i.test(b.resource.src)||
    !b.region&&(s.naturalWidth!==w||s.naturalHeight!==h))return;
 const level=Math.min(5,Math.floor(-.5*Math.log2(ratio))),factor=1<<level;
 const levels=b.mips??=[];
 let m=levels[level];
 if(!m||m.resource.source!==s||m.resource.src!==s.src){
  if(m)retireImage(m);
  m=levels[level]=new BaseTexture(s,{width:Math.ceil(w/factor),height:Math.ceil(h/factor),scaleMode:1});
  m.region=b.region||[0,0,w,h];m.mipLevel=level;
 }else if(m.sent||uploads.has(m))mipStats.hits++;
 return m;
}
// Generate only on upload or explicit CPU readback. Repeated 2:1 bilinear
// reductions average premultiplied colours. Start at the exact frame bounds
// so adjacent atlas art and BC7 edge padding never enter the pyramid.
function drawMip(target,source,region,level){
 let [x,y,w,h]=region,tmp;
 try{
  for(let i=1;i<=level;i++){
   const W=Math.ceil(w/2),H=Math.ceil(h/2);
   const c=i===level?target:canvas(W,H);
   const g=c.getContext('2d',{willReadFrequently:true});
   g.imageSmoothingEnabled=true;g.imageSmoothingQuality='low';
   g.drawImage(source,x,y,w,h,0,0,W,H);
   if(tmp)tmp.width=tmp.height=0;
   tmp=i===level?null:c;
   source=c;x=y=0;w=W;h=H;
  }
 }finally{if(tmp)tmp.width=tmp.height=0}
}
// Character sheets have different scale factors and mask sampling rules.
function sampled(t){
 if(!t?.valid||t.rotate||t.baseTexture.framebuffer||t.baseTexture.gameAtlas)return t;
 const b=t.baseTexture,f=t.frame,r=b.resolution;
 if(t.slice){
  const sub=t.slice.baseTexture;
  const [x,y,w,h]=sub.region;
  if(sub.resource.source===b.resource.source&&sub.sheetRevision===b.revision&&sub.scaleMode===b.scaleMode&&
     sub.resolution===r&&x===Math.round(f.x*r)&&y===Math.round(f.y*r)&&w===Math.round(f.width*r)&&h===Math.round(f.height*r))return t.slice;
  retireImage(sub);t.slice=null;
 }
 if(f.width*f.height*2>b.width*b.height||!b.resource.src.includes('/TextureAtlas/')||b.resource.src.includes('/game_'))return t;
 const sub=new BaseTexture(b.resource.source,{width:f.width,height:f.height,resolution:r,scaleMode:b.scaleMode});
 const w=sub.realWidth,h=sub.realHeight;
 sub.sheetRevision=b.revision;
 sub.region=[Math.round(f.x*r),Math.round(f.y*r),w,h];
 // Only private color slices can grow. Preserve their logical frame and
 // UV extent. A replicated edge avoids a seam at the last BC7 block.
 if(kd11Output.bc7&&((w|h)&3)&&w*h>=16384&&!/displacement/i.test(b.resource.src)){
  const pw=(w+3)&~3,ph=(h+3)&~3;
  sub.setSize(pw/r,ph/r);sub.padded=true;
  return t.slice=new Texture(sub,new Rectangle(0,0,w/r,h/r),t.orig,t.trim,0);
 }
 return t.slice=new Texture(sub,null,t.orig,t.trim,0);
}
// Convert screen positions to the atlas UV of each transformed portrait mask.
function layerMasks(o,m,p,t){
 let n=0;
 for(const f of o.filters||[]){
  const s=f?.maskSprite,kind=f?.constructor.name;
  if(!s||n===4||f.enabled===false||s.destroyed||!s.texture?.valid||
     !['EraseFilter','DisplaceFilter'].includes(kind))continue;
  const q=s.matrix(p),u=sampled(s.texture),b=u.baseTexture,g=u.frame,z=u.trim||u.orig;
  b.exact=true;
  const det=q.a*q.d-q.c*q.b;
  // KD renders masks to private, premultiplied textures. Reuse them
  // directly, without asking the canvas uploader for a second copy.
  if(!det||u.rotate||b===drawingTarget||b.framebuffer&&!b.sent)continue;
  const a=q.d/det,c=-q.c/det,d=-q.b/det,e=q.a/det;
  const x=(g.x+(s.anchor.x*u.width-(u.trim?.x||0)-q.tx*a-q.ty*c)*g.width/z.width)/b.width;
  const y=(g.y+(s.anchor.y*u.height-(u.trim?.y||0)-q.tx*d-q.ty*e)*g.height/z.height)/b.height;
  const inv=m.a*m.d-m.b*m.c;if(!inv)continue;
  const sx=(f.scale?.x??0)/Math.hypot(q.a,q.b),sy=(f.scale?.y??0)/Math.hypot(q.c,q.d);
  const values=[a*g.width/z.width/b.width,c*g.width/z.width/b.width,x,kind==='EraseFilter'?1:2,
   d*g.height/z.height/b.height,e*g.height/z.height/b.height,y,b.framebuffer?1:0,
   g.x/b.width,g.y/b.height,g.right/b.width,g.bottom/b.height,
   (m.d*q.a-m.c*q.b)*sx/inv/t.baseTexture.width,(m.d*q.c-m.c*q.d)*sy/inv/t.baseTexture.width,
   (m.a*q.b-m.b*q.a)*sx/inv/t.baseTexture.height,(m.a*q.d-m.b*q.c)*sy/inv/t.baseTexture.height];
  if(!values.every(Number.isFinite))continue;
  b.used=clock;if(!b.framebuffer&&(!b.sent||b.dirty))uploads.add(b);
  if(b.framebuffer)diag.preparedMasks=(diag.preparedMasks||0)+1;
  reserve(18);stream[pos++]=7;stream[pos++]=b.id;stream.set(values,pos);pos+=16;n++;
 }
 return n;
}
// Tag only the player's current flat submeshes. Preserve the game's hash and texture ownership.
const flatTargets=new WeakMap();
// Only the retained crop can contribute pixels. Keep separate old/new
// bounds so rebuilding a smaller layer still clears its previous extent.
let planeBoxes=new Map();
function portraitLayer(rt,container){
 if(rt.baseTexture.realWidth<512||rt.baseTexture.realHeight<512||
    typeof KDCurrentModels==='undefined'||typeof KinkyDungeonPlayer==='undefined'||
    typeof KDMAINPORTRAITID==='undefined'||KDSubmeshEditor||KDToggles.ModelMultisample)return;
 const layers=KDCurrentModels.get(KinkyDungeonPlayer)?.Containers.get(KDMAINPORTRAITID)?.Submeshes;
 if(!layers)return;
 for(const [name,s] of layers){
  if(s.rt!==rt||s.container!==container||s.matrix?.length!==8||KDSubmeshEditorBuffers.has(name))continue;
  if(s.mesh?.constructor===SimplePlane&&s.mesh.texture===rt&&s.mesh.n===2&&s.mesh.m===2)return name;
 }
}
// A new outfit or pose can rebuild the mesh while retaining its previous
// render texture. Remember only the layer name, never the old display tree.
function currentPlane(o,t){
 const name=flatTargets.get(t.baseTexture);
 if(name===undefined||KDSubmeshEditorBuffers.has(name)||KDRTActive.get(o)!==t)return false;
 const c=KDCurrentModels.get(KinkyDungeonPlayer)?.Containers.get(KDMAINPORTRAITID);
 const layer=c?.Submeshes.get(name);
 return layer?.mesh===o&&layer.rt===t&&layer.matrix?.length===8&&o.parent===c.Mesh;
}
// Derive conservative bounds from the actual submitted geometry, including transformed corners.
// DX11 offsets the viewport by integer texels so masks keep their original coordinate space.
function compact(begin,base,layer){
 const W=base.realWidth,H=base.realHeight,sx=W/base.width,sy=H/base.height;
 let l=W,t=H,r=0,b=0;
 for(let i=begin+7;i<pos;){
  if(stream[i]===7){i+=18;continue}
  if(stream[i]!==4||i+34>pos)return;
  for(let k=i+6;k<i+14;k+=2){
   const x=stream[k]*sx,y=stream[k+1]*sy;
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
  }
  i+=34;
 }
 l=Math.max(0,16*Math.floor((l-12)/16));t=Math.max(0,16*Math.floor((t-12)/16));
 r=Math.min(W,16*Math.ceil((r+12)/16));b=Math.min(H,16*Math.ceil((b+12)/16));
 if(!(r>l&&b>t))return;
 if((r-l)*(b-t)>.8*W*H){l=t=0;r=W;b=H}
 reserve(5);stream.copyWithin(begin+11,begin+7,pos);pos+=4;
 stream[begin]=8;stream.set([l,t,r-l,b-t],begin+7);
 stream[pos++]=9;flatTargets.set(base,layer);
 base.planeCrop=[l/W,t/H,r/W,b/H];
 diag.layerUpdates=(diag.layerUpdates||0)+1;
}
let drawingTarget=false;
function planeBox(t,i,crop){
 const x=t[i+6],y=t[i+7],w=t[i+8]-x,h=t[i+11]-y;
 const l=x+crop[0]*w,r=x+crop[2]*w,top=y+crop[1]*h,b=y+crop[3]*h;
 return [Math.min(l,r)-1,Math.min(top,b)-1,Math.max(l,r)+1,Math.max(top,b)+1];
}
function flatPlane(o,t){
 if(o.n!==2||o.m!==2||o.geometry.buffers[1]._updateID!==o.geometry.gridUV)return false;
 const v=o.geometry.buffers[0].data,w=Math.fround(t.width),h=Math.fround(t.height);
 return !v[0]&&!v[1]&&v[2]===w&&!v[3]&&!v[4]&&v[5]===h&&v[6]===w&&v[7]===h;
}
function drawSprite(o,m,a,clip,fx,p){
 const t=sampled(o.texture);if(!t?.valid)return;
 const b=t.baseTexture,f=t.frame,z=t.trim||t.orig;
 const x=(t.trim?.x||0)-t.width*o.anchor.x,y=(t.trim?.y||0)-t.height*o.anchor.y;
 // Only the native light layer knows the transparent margins of its
 // generated canvas. Leave custom UVs, filters, warps and rotations alone.
 const lit=b.rkLightBounds;
 if(lit&&!drawingTarget&&o.constructor===Sprite&&!o.filters?.length&&!o.blendMode&&
    !m.b&&!m.c&&m.a>0&&m.d>0&&!t.rotate&&!t.trim&&!f.x&&!f.y&&
    f.width===b.width&&f.height===b.height&&z.width===b.width&&z.height===b.height&&b.resolution===1){
  clip=[Math.max(clip[0],m.tx+(x+lit[0])*m.a),Math.max(clip[1],m.ty+(y+lit[1])*m.d),
   Math.min(clip[2],m.tx+(x+lit[2])*m.a),Math.min(clip[3],m.ty+(y+lit[3])*m.d)];
 }
 if(o instanceof SimplePlane&&!flatPlane(o,t)){
  if(b.framebuffer&&!b.sent)return;
  const {n,m:rows}=o,buf=o.geometry.buffers[0].data,verts=new Float32Array(8);
  const su=f.width/b.width,sv=f.height/b.height,uv=o.geometry.buffers[1].data;
  // A mod can rebuild a previously flat plane as a dense mesh. Only
  // skip cells whose texture coordinates miss its retained pixels.
  const crop=b.planeCrop&&o.geometry.buffers[1]._updateID===o.geometry.gridUV?b.planeCrop:null;
  const left=crop?Math.floor(crop[0]*(n-1)):0,top=crop?Math.floor(crop[1]*(rows-1)):0;
  const right=crop?Math.ceil(crop[2]*(n-1)):n-1,bottom=crop?Math.ceil(crop[3]*(rows-1)):rows-1;
  for(let j=top;j<bottom;j++)for(let i=left;i<right;i++){
   const k=(j*n+i)*2;
   for(let q=0;q<4;q++){const l=k+2*((q&1)+(q>>1)*n);verts[2*q]=buf[l];verts[2*q+1]=buf[l+1]}
   quad(b,o,m,0,0,1,1,f.x/b.width+uv[k]*su,f.y/b.height+uv[k+1]*sv,
    f.x/b.width+uv[k+2]*su,f.y/b.height+uv[k+2*n+1]*sv,o.tint,a,clip,fx,null,0,0,t.rotate,verts);
  }
 }else{
  const mark=pos;
  if(drawingTarget&&o.filters?.length)layerMasks(o,m,p,t);
  const after=pos;
  const pack=!drawingTarget&&b.gameAtlas&&!b.scaleMode&&!t.rotate&&!o.filters?.length&&b.width===2048&&b.height===2048;
  quad(b,o,m,x,y,z.width,z.height,f.x/b.width,f.y/b.height,f.right/b.width,f.bottom/b.height,o.tint,a,clip,fx,null,0,0,t.rotate,null,pack?t:null);
  if(pos===after)pos=mark;
  else if(!drawingTarget&&b.framebuffer&&o.constructor===SimplePlane&&currentPlane(o,t)&&
   o.n===2&&o.m===2&&!o.mask&&!o.filters?.length&&!o.children.length&&!o.blendMode&&
   !m.b&&!m.c&&m.a!==0&&m.d!==0&&!t.rotate&&!t.trim&&!x&&!y&&a===1&&fx.alpha===1&&
   !KDSubmeshEditor&&!KDToggles.ModelMultisample){
   // Both audit paths sample the same physical texel. -2 bypasses tile removal.
   stream[after+29]=-1;
   if(b.planeCrop)planeBoxes.set(b.id,planeBox(stream,after,b.planeCrop));
  }
 }
}
// One arc can be 48 rotated quads. After a fully visible run matches,
// compare the shared transform and clip once, then just the public fields
// of each segment. This still observes direct edits by mods. Seven values
// per segment plus a 12-value header fit in the existing eight-key slots.
function drawShapes(o,m,a,clip,fx){
 const shapes=o.shapes,len=shapes.length,b=Texture.WHITE.baseTexture;
 const eligible=scene&&!o.hasPolygons&&len>=12&&pos+len*34<=scene.end&&fx===baseFX&&b.valid&&
  !b.framebuffer&&o instanceof Graphics&&Array.isArray(shapes)&&shapes[Symbol.iterator]===Array.prototype.values;
 const n=eligible?(pos-scene.start)/34:0,i=n*keySize;
 const keys=eligible&&scene.keys,prior=eligible&&scene.reusedWords;
 if(eligible&&scene.flags[n]===runHead&&keys[i]===len&&
    stream[pos+1]===b.id&&stream[pos+2]===((o.blendMode||0)&3)&&stream[pos+3]===(b.scaleMode?1:0)&&
    keys[i+1]===a&&keys[i+2]===m.a&&keys[i+3]===m.b&&keys[i+4]===m.c&&keys[i+5]===m.d&&
    keys[i+6]===m.tx&&keys[i+7]===m.ty&&keys[i+8]===clip[0]&&keys[i+9]===clip[1]&&
    keys[i+10]===clip[2]&&keys[i+11]===clip[3]){
  let j=0;
  for(let k=i+12;j<len;j++,k+=7){
   const r=shapes[j];
   if(keys[k]!==r.x||keys[k+1]!==r.y||keys[k+2]!==r.w||keys[k+3]!==r.h||
      keys[k+4]!==r.tint||keys[k+5]!==r.alpha||keys[k+6]!==r.rot)break;
  }
  if(j===len){
   b.used=clock;if(!b.sent||b.dirty)uploads.add(b);
   scene.reusedWords+=len*34;pos+=len*34;counts.hits+=len;counts.shapeHits+=len;
   return;
  }
 }
 for(const r of shapes)quad(b,o,m,0,0,0,0,0,0,1,1,0,a,clip,fx,r,0,0,0,r.corners);
 // A cull, invalid segment or miss keeps the regular per-slot path.
 if(!eligible||scene.reusedWords-prior!==len*34)return;
 scene.flags.fill(runBody,n,n+len);
 keys[i]=len;keys[i+1]=a;keys[i+2]=m.a;keys[i+3]=m.b;keys[i+4]=m.c;keys[i+5]=m.d;
 keys[i+6]=m.tx;keys[i+7]=m.ty;
 keys[i+8]=clip[0];keys[i+9]=clip[1];keys[i+10]=clip[2];keys[i+11]=clip[3];
 for(let j=0,k=i+12;j<len;j++,k+=7){
  const r=shapes[j];
  if(!Number.isFinite(r.x)||!Number.isFinite(r.y)||!Number.isFinite(r.w)||!Number.isFinite(r.h)||
     !Number.isFinite(r.tint)||!Number.isFinite(r.alpha)||!Number.isFinite(r.rot))return;
  keys[k]=r.x;keys[k+1]=r.y;keys[k+2]=r.w;keys[k+3]=r.h;
  keys[k+4]=r.tint;keys[k+5]=r.alpha;keys[k+6]=r.rot;
 }
 scene.flags[n]=runHead;
}
function traverse(o,p,a,clip,fx,board){
 if(!o||!o.visible||!o.renderable||o.isMask||o.destroyed||o.alpha<=0)return;
 const m=o.matrix(p);a*=o.alpha;o.worldAlpha=a;
 if(o.mask){
  const v=o.mask,b=v.getLocalBounds(),t=v.matrix(v.parent?.worldTransform||identity);
  const x=t.tx+b.x*t.a,y=t.ty+b.y*t.d;
  clip=[Math.max(clip[0],x),Math.max(clip[1],y),Math.min(clip[2],x+b.width*t.a),Math.min(clip[3],y+b.height*t.d)];
 }
 if(board&&o===board.obj){
  quad(board.b,o,identity,0,0,2000,1000,0,0,1,1,0xffffff,1,clip,board.fx,null,board.light,board.fog);return;
 }
 fx=effects(o===board?.skip?null:o.filters,fx);
 if(o instanceof Sprite)drawSprite(o,m,a,clip,fx,p);
 if(o.shapes)drawShapes(o,m,a,clip,fx);
 if(o.sortableChildren&&o.sortDirty)o.sortChildren();
 if(o.children.length!==0)for(const child of o.children)traverse(child,m,a,clip,fx,board);
}

let pending=0,delivery=Promise.resolve();
const dirty=new Set();
const counts=diag.cache={partial:0,multiple:0,full:0,reused:0,map:0,hits:0,misses:0,shapeHits:0};
function sameQuad(prior,i,j){
 // Compare pairs of float32 fields without reinterpreting signed zero or
 // creating typed-array views for each of the 34-word records.
 for(let k=0;k<34;k+=2)
  if(stream[i+k]!==prior[j+k]||stream[i+k+1]!==prior[j+k+1])return false;
 return true;
}
function same(start,prior,cache){
 if(!prior||prior.length!==pos-start)return false;
 for(let i=0;i<7;i++)if(prior[i]!==stream[start+i])return false;
 if(cache?.reusedWords===prior.length-7)return true;
 for(let i=7;i<prior.length;i+=34){
  if(cache&&cache.flags[(i-7)/34]>=reused)continue;
  if(!sameQuad(prior,start+i,i))return false;
 }
 return true;
}
function snapshot(start,end,prior){
 const length=end-start;
 let saved=prior;
 if(prior?.length!==length){
  // Vary the view when a tooltip or animated sprite changes the count.
  // Release large backing stores when leaving a busy screen.
  const capacity=prior?prior.buffer.byteLength/4:0;
  if(prior&&length<=capacity&&length*2>=capacity)saved=new Float32Array(prior.buffer,0,length);
  else if(prior&&length>=4096){
   const storage=new Float32Array(length+Math.ceil(length/16));
   saved=storage.subarray(0,length);
  }else saved=new Float32Array(length);
 }
 saved.set(stream.subarray(start,end));
 return saved;
}
function depends(i){
 return dirty.has(stream[i+1])||stream[i+4]&&dirty.has(stream[i+4])||stream[i+5]&&dirty.has(stream[i+5]);
}
function boardCache(begin,renderer){
 peakWords=Math.max(peakWords,pos);
 const cache=endSceneCache();
 const id=renderer.board.id;
 // The lighting and portrait passes can run without changing map pixels.
 // Only skip the map if its geometry and every input resource are stable.
 if(!diag.forceFull&&same(begin,renderer.lastBoard,cache)){
  for(const b of uploads)dirty.add(b.id);
  let changed=false;
  if(dirty.size>1)for(let i=begin+7;i<pos;i+=34)if(depends(i)){changed=true;break}
  if(!changed){pos=begin;dirty.delete(id);counts.map++;return}
 }
 // This private target is cleared to transparent and composited 1:1.
 // Light and fog only modify its existing pixels. Track both the current
 // and previous occupied bounds, including a guard for linear filtering.
 let l=2000,t=1000,r=0,b=0;
 for(let i=begin+7;i<pos;i+=34){
  l=Math.min(l,stream[i+6],stream[i+8],stream[i+10],stream[i+12]);
  t=Math.min(t,stream[i+7],stream[i+9],stream[i+11],stream[i+13]);
  r=Math.max(r,stream[i+6],stream[i+8],stream[i+10],stream[i+12]);
  b=Math.max(b,stream[i+7],stream[i+9],stream[i+11],stream[i+13]);
 }
 renderer.boardBox=[l-1,t-1,r+1,b+1];
 renderer.lastBoard=snapshot(begin,pos,renderer.lastBoard);
}
function stageCache(start,renderer){
 peakWords=Math.max(peakWords,pos);
 const cache=endSceneCache();
 const first=start+7,last=renderer.last,end=pos,s=outputScale;
 // Up to six disjoint screen rectangles. Reuse their coordinates across
 // frames, including repeated merges while a moving map invalidates tiles.
 const boxes=renderer.damage??=new Int32Array(6*4);
 let used=0;
 // Compute the union of the old and new locations without joining distant changes.
 // Each rectangle is disjoint, so transparent foreground pixels blend just once.
 let full=!last||diag.forceFull,changed=full;
 const extent=(v,i)=>{
  const map=v[i+1]===renderer.board.id?(v===last?renderer.lastBox:renderer.boardBox):
    v[i+29]===-1&&(v===last?renderer.lastPlanes:planeBoxes)?.get(v[i+1]);
  let l=Math.max(0,Math.floor(Math.max(v[i+22],map?map[0]:Math.min(v[i+6],v[i+8],v[i+10],v[i+12]))*s)-2);
  let t=Math.max(0,Math.floor(Math.max(v[i+23],map?map[1]:Math.min(v[i+7],v[i+9],v[i+11],v[i+13]))*s)-2);
  let r=Math.min(2000*s,Math.ceil(Math.min(v[i+24],map?map[2]:Math.max(v[i+6],v[i+8],v[i+10],v[i+12]))*s)+2);
  let b=Math.min(1000*s,Math.ceil(Math.min(v[i+25],map?map[3]:Math.max(v[i+7],v[i+9],v[i+11],v[i+13]))*s)+2);
  if(l>=r||t>=b)return;
  if(!Number.isFinite(l+t+r+b)){full=true;return}
  // A seventh animated sprite needn't invalidate the entire display. Fit
  // it into the region that adds the fewest pixels. Recheck intersections
  // after every merge so no pair of scissors can draw the same pixel.
  while(used){
   let join=-1,cheapest=Infinity;
   for(let j=0;j<used;j+=4){
    const x=boxes[j],y=boxes[j+1],u=boxes[j+2],v=boxes[j+3];
    if(l>=x&&t>=y&&r<=u&&b<=v)return;
    if(l<=u+8&&t<=v+8&&r>=x-8&&b>=y-8){join=j;break}
    if(used===boxes.length){
     const extra=(Math.max(r,u)-Math.min(l,x))*(Math.max(b,v)-Math.min(t,y))-(u-x)*(v-y);
     if(extra<cheapest){cheapest=extra;join=j}
    }
   }
   if(join<0)break;
   l=Math.min(l,boxes[join]);t=Math.min(t,boxes[join+1]);r=Math.max(r,boxes[join+2]);b=Math.max(b,boxes[join+3]);
   used-=4;
   if(join<used)boxes.copyWithin(join,used,used+4);
  }
  if((r-l)*(b-t)>950000*s*s){full=true;return}
  boxes[used++]=l;boxes[used++]=t;boxes[used++]=r;boxes[used++]=b;
 };
 const match=(i,j)=>{
  if((i-first!==j||!cache||!(cache.flags[j/34]>=reused))&&!sameQuad(last,i,j))return false;
  if(dirty.size&&depends(i)){extent(stream,i);extent(last,j)}
  return true;
 };
 if(!full&&last.length===end-first){
  if(dirty.size||cache?.reusedWords!==last.length){
   for(let i=first,j=0;!full&&i<end;i+=34,j+=34){
    if(!match(i,j)){
     extent(stream,i);extent(last,j);
     // Both extents have consumed the old record. Update just this slot
     // unless we fall back to a complete snapshot below.
     if(!full)for(let k=0;k<34;k++)last[j+k]=stream[i+k];
    }
   }
  }
 }else if(!full){
  // Animated quads can change on both sides of an insertion. Walk a
  // common subsequence so an unchanged map or portrait in the middle
  // survives added labels. Every unmatched record still damages its own
  // bounds, and every retained pair checks its texture dependencies.
  changed=true;
  let n=0,a=end-first,b=last.length;
  while(!full&&n<a&&n<b&&match(first+n,n))n+=34;
  while(!full&&n<a&&n<b&&match(first+a-34,b-34)){a-=34;b-=34}
  let i=n,j=n;
  while(!full&&i<a&&j<b){
   if(match(first+i,j)){i+=34;j+=34;continue}
   // Try the net shift first, then small local insertions and removals.
   // Bound the search even when the entire screen has changed.
   let shift=(a-i)-(b-j);
   if(!shift||!sameQuad(last,first+i+Math.max(shift,0),j-Math.min(shift,0))){
    shift=0;
    for(let k=34;k<=34*8;k+=34){
     if(i+k<a&&sameQuad(last,first+i+k,j)){shift=k;break}
     if(j+k<b&&sameQuad(last,first+i,j+k)){shift=-k;break}
    }
   }
   if(!shift){extent(stream,first+i);extent(last,j);i+=34;j+=34;continue}
   if(shift>0)for(const until=i+shift;!full&&i<until;i+=34)extent(stream,first+i);
   else for(const until=j-shift;!full&&j<until;j+=34)extent(last,j);
  }
  for(;!full&&i<a;i+=34)extent(stream,first+i);
  for(;!full&&j<b;j+=34)extent(last,j);
 }
 if(changed||full)renderer.last=snapshot(first,end,last);
 renderer.lastBox=renderer.boardBox;dirty.clear();
 const previous=renderer.lastPlanes;
 renderer.lastPlanes=planeBoxes;
 planeBoxes=previous||new Map();planeBoxes.clear();
 let area=0;
 for(let i=0;i<used;i+=4)area+=(boxes[i+2]-boxes[i])*(boxes[i+3]-boxes[i+1]);
 if(full||area>950000*s*s){
  if(diag.forceFull)for(let i=first+29;i<end;i+=34)if(stream[i]===-1)stream[i]=-2;
  counts.full++;return;
 }
 if(!used){pos=first;stream[start+6]=0;counts.reused++;return}
 counts.partial++;pos=start;
 if(used>4)counts.multiple++;
 const v=renderer.last;
 for(let j=0;j<used;j+=4){
  // Test in scene coordinates. The scissor command still uses output pixels.
  const l=boxes[j]/s,t=boxes[j+1]/s,r=boxes[j+2]/s,b=boxes[j+3]/s;
  bind(null,2000,1000,2);reserve(4);
  for(let k=j;k<j+4;k++)stream[pos++]=boxes[k];
  for(let i=0;i<v.length;i+=34){
   if(v[i+6]<=l&&v[i+8]<=l&&v[i+10]<=l&&v[i+12]<=l||
      v[i+6]>=r&&v[i+8]>=r&&v[i+10]>=r&&v[i+12]>=r||
      v[i+7]<=t&&v[i+9]<=t&&v[i+11]<=t&&v[i+13]<=t||
      v[i+7]>=b&&v[i+9]>=b&&v[i+11]>=b&&v[i+13]>=b)continue;
   const box=v[i+29]===-1&&renderer.lastPlanes.get(v[i+1]);
   if(box&&(box[2]<=l||box[0]>=r||box[3]<=t||box[1]>=b))continue;
   reserve(34);for(let k=0;k<34;k++)stream[pos++]=v[i+k];
  }
 }
}
// Keep fixed-length records while comparing the scene. Before crossing the
// Electron bridge, omit fields implied by ordinary axis-aligned sprites.
// 11 carries a UV rectangle and orientation, 12 samples a whole texture.
// Masks, warped geometry and custom shading keep their full records.
function encode(){
 const v=stream;
 let i=0,out=0,w=0,h=0;
 while(i<pos){
  const op=v[i];
  let n;
  if(op===4){
   if(!v[i+4]&&!v[i+5]&&v[i+6]===v[i+10]&&v[i+7]===v[i+9]&&
      v[i+8]===v[i+12]&&v[i+11]===v[i+13]&&
      v[i+22]===0&&v[i+23]===0&&v[i+24]===w&&v[i+25]===h&&
      !v[i+27]&&v[i+28]===1&&v[i+29]>=0&&!v[i+30]&&
      v[i+31]===1&&v[i+32]===1&&v[i+33]===1){
    const whole=!v[i+14]&&!v[i+15]&&v[i+16]===1&&v[i+17]===1&&!v[i+29];
    v[out++]=whole?12:11;v[out++]=v[i+1];v[out++]=v[i+2]+4*v[i+3]+8*v[i+26];
    v[out++]=v[i+6];v[out++]=v[i+7];v[out++]=v[i+12];v[out++]=v[i+13];
    if(!whole){v[out++]=v[i+14];v[out++]=v[i+15];v[out++]=v[i+16];v[out++]=v[i+17];v[out++]=v[i+29]}
    v[out++]=v[i+18];v[out++]=v[i+19];v[out++]=v[i+20];v[out++]=v[i+21];
    i+=34;continue;
   }
   n=34;
  }else if(op===3||op===8){
   w=v[i+2];h=v[i+3];n=op===8||v[i+6]===2?11:7;
  }else if(op===7)n=18;
  else if(op===2)n=2;
  else if(op===9||op===6)n=1;
  else throw Error('Unexpected scene opcode '+op);
  if(i!==out)v.copyWithin(out,i,i+n);
  out+=n;i+=n;
 }
 return new Uint8Array(v.buffer.slice(0,out*4));
}
// Experimental straight RGBA input for generated textures. If a mod takes
// the canvas, keep it authoritative from that point on, including mod edits.
const rawImages=new WeakMap();
diag.directLighting=false;
diag.directUploads=0;
diag.createRGBA=(w,h)=>{
 const image=new ImageData(w,h);
 const base=new BaseTexture(null,{width:w,height:h,scaleMode:window.PIXI.SCALE_MODES.LINEAR});
 let ctx;
 rawImages.set(base,image);
 Object.defineProperty(base.resource,'source',{
  configurable:true,
  get(){
   const c=canvas(w,h);
   ctx=c.getContext('2d',{willReadFrequently:true});
   ctx.putImageData(image,0,0);
   this.source=c;
   return c;
  },
  set(value){
   rawImages.delete(base);
   Object.defineProperty(this,'source',{value,writable:true,configurable:true});
  }
 });
 return {texture:new Texture(base),image,commit(){
  if(base.destroyed)return;
  if(ctx)ctx.putImageData(image,0,0);
  base.update();
 }};
};
// Snapshot dimensions before yielding. A mod may dispose or resize a source
// while the previous upload is in transit. Atlas patches stay ordered.
function upload(b){
 const raw=rawImages.get(b);
 if(raw&&raw.width===b.realWidth&&raw.height===b.realHeight){
  const {width:w,height:h}=raw;
  diag.directUploads++;
  return {rgba:raw.data.slice(),w,h,header:[kd11Output.bc7?13:1,b.id,w,h],size:16+raw.data.length};
 }
 const source=b.resource.source;
 if(!source&&!b.destroyed)throw Error('Missing source for texture '+b.id);
 const w=source?b.realWidth:1,h=source?b.realHeight:1;
 const image=source&&typeof HTMLImageElement!=='undefined'&&source instanceof HTMLImageElement;
 const worker=image&&!b.exact&&!/displacement/i.test(b.resource.src)&&!b.region&&!b.page&&source.complete&&source.naturalWidth===w&&source.naturalHeight===h&&
  w*h>=262144&&/\.png(?:[?#]|$)/i.test(b.resource.src);
 const header=b.page?[10,b.id,b.x,b.y,w,h]:[kd11Output.bc7&&(!image||b.exact||/displacement/i.test(b.resource.src))?13:1,b.id,w,h];
 // The native device can outlive a page reload and retain a non-atlas texture at this ID.
 // Retire it before the first patch only. Subsequent patches share the same pixels.
 if(b.page&&!b.page.sent)header.unshift(2,b.id);
 if(b.mipLevel){
  mipStats.uploads++;mipStats.bytes+=4*w*h;mipStats.sourceBytes+=4*b.region[2]*b.region[3];
  if(!b.retired&&!b.sent)mipStats.residentBytes+=4*w*h;
 }
 return {source,region:b.region,padded:b.padded,mipLevel:b.mipLevel,w,h,header,worker,size:header.length*4+4*w*h};
}
function pixels({source:s,w,h,header,region,padded,mipLevel,rgba},data,offset){
 new Float32Array(data.buffer,offset,header.length).set(header);
 if(rgba){data.set(rgba,offset+header.length*4);return}
 if(!s)return;
 const c=s instanceof HTMLCanvasElement&&s.width===w&&s.height===h?s:canvas(w,h);
 try{
  const g=c.getContext('2d',{willReadFrequently:true});
  if(mipLevel)drawMip(c,s,region,mipLevel);
  else if(padded)g.drawImage(s,...region,0,0,region[2],region[3]);
  else if(region)g.drawImage(s,...region,0,0,w,h);
  else if(c!==s)g.drawImage(s,0,0,w,h);
  const start=offset+header.length*4;
  data.set(g.getImageData(0,0,w,h).data,start);
  if(padded){
   const p=new Uint32Array(data.buffer,start,w*h),x=region[2],y=region[3];
   if(x<w)for(let row=0;row<y;row++)p.fill(p[row*w+x-1],row*w+x,(row+1)*w);
   for(let row=y;row<h;row++)p.copyWithin(row*w,(y-1)*w,y*w);
  }
 }finally{if(c!==s)c.width=c.height=0}
}
let worker,retire,workerDisabled=false;
function stopWorker(){worker?.terminate();worker=null}
async function asyncPixels(entry){
 let image,timer;
 try{
  clearTimeout(retire);
  worker??=new Worker('./rusted-kinks/upload-worker.js');
  image=await createImageBitmap(entry.source);
  if(image.width!==entry.w||image.height!==entry.h)throw Error('Image dimensions changed');
  const result=await new Promise((resolve,reject)=>{
   timer=setTimeout(reject,4000);
   worker.onmessage=event=>resolve(event.data);
   worker.onerror=event=>{event.preventDefault();reject()};
   worker.postMessage({image,id:entry.header[1]},[image]);
  });
  if(!(result instanceof Uint8Array)||result.length!==entry.size)throw Error('Invalid bitmap');
  worker.onmessage=worker.onerror=null;
  retire=setTimeout(stopWorker,3000);
  diag.workerUploads++;
  return result;
 }catch{
  stopWorker();workerDisabled=true;diag.workerFallbacks++;
  return null;
 }finally{image?.close();clearTimeout(timer)}
}
async function send(queue,bytes){
 let pendingUpload,failed;
 try{
  // Fill one contiguous batch while Electron accepts its predecessor.
  // There is never more than one upload IPC outstanding and the draw is last.
  for(let i=0;i<queue.length;){
   const start=i,first=queue[i++];
   let length=first.size,data=null;
   if(first.worker&&!workerDisabled&&typeof Worker==='function'&&typeof createImageBitmap==='function')
    data=await asyncPixels(first);
   if(!data){
    while(i<queue.length&&!queue[i].worker&&length+queue[i].size<=4194304)length+=queue[i++].size;
    const merge=i===queue.length&&length+bytes.length<=8388608;
    data=new Uint8Array(length+(merge?bytes.length:0));
    let offset=0;
    for(let j=start;j<i;j++){
     const entry=queue[j];pixels(entry,data,offset);offset+=entry.size;
    }
    if(merge){data.set(bytes,length);bytes=data;break}
   }
   if(pendingUpload)await pendingUpload;
   if(failed)throw failed;
   diag.bytes+=length;
   pendingUpload=kd11Output.packet(data).catch(e=>{failed=e});
  }
  if(pendingUpload)await pendingUpload;
  if(failed)throw failed;
  diag.bytes+=bytes.length;diag.stats=await kd11Output.packet(bytes);
 }catch(e){error(e);diag.fatal=true}
 finally{pending--}
}
let refresh=true;
const invalidate=()=>{refresh=true;wakeScreen()};
kd11Output.onRefresh?.(invalidate);
for(const event of ['resize','focus','pageshow'])addEventListener(event,invalidate);
document.addEventListener?.('visibilitychange',invalidate);
let lastBounds='';
// The native child window covers Chromium regardless of CSS z-index.
// Reserve panel rectangles, including labels, drag handles and tooltips.
const domControls='input,textarea,select,button,dialog[open],.custom-select,.select-items,.kd-hybrid-compatibility-dialog,#kt-connection-dialog,#kt-host-dialog,#kt-panel,#rk-frame-meter,[role=dialog],[data-rk-overlay]';
function overlayBounds(view,r,d,a){
 function visit(el){
  if(el===view||el.id==='MainCanvas'||a.length>=4096||/^(SCRIPT|STYLE|LINK|META|TEMPLATE)$/.test(el.tagName))return;
  const style=getComputedStyle(el);
  if(style.display==='none'||style.opacity==='0'||style.contentVisibility==='hidden')return;
  const control=el.matches(domControls);
  const positioned=style.position==='fixed'||style.position==='absolute'||style.position==='sticky'||Number(style.zIndex)>0;
  if((control||positioned)&&style.visibility==='visible'&&!el.contains(view)&&
     (el.tagName!=='CANVAS'||control||Number(style.zIndex)>0)){
   const b=el.getBoundingClientRect();
   // A transparent layout wrapper can span the whole game. Recurse into
   // its interactive children instead of blanking the entire viewport.
   const clear=style.backgroundColor==='rgba(0, 0, 0, 0)'&&style.backgroundImage==='none';
   const wrapper=clear&&!control&&(el.childElementCount||!el.textContent?.trim())&&
    !el.matches('img,svg,canvas,iframe,video')&&style.boxShadow==='none'&&style.borderStyle==='none';
   if(!wrapper&&b.width>0&&b.height>0){
    const left=Math.max(0,Math.floor((b.left-r.x)*d)),top=Math.max(0,Math.floor((b.top-r.y)*d));
    const right=Math.min(Math.ceil(a[2]),Math.ceil((b.right-r.x)*d));
    const bottom=Math.min(Math.ceil(a[3]),Math.ceil((b.bottom-r.y)*d));
    if(right>left&&bottom>top)a.push(left,top,right,bottom);
    // Skip large panel subtrees. A custom select can extend past its box.
    if(!el.matches('.custom-select'))return;
   }
  }
  for(const child of el.children)visit(child);
 }
 for(const el of document.body?.children||[])visit(el);
}
function bounds(view){
 const d=devicePixelRatio,r=view.getBoundingClientRect(),a=[r.x*d,r.y*d,r.width*d,r.height*d];
 // A child HWND sits above Chromium even when the DOM backdrop has a high
 // z-index. Cut out the whole report, including its dimmed background.
 if(document.getElementById('kinky-dungeon-crash-report'))a.push(0,0,Math.ceil(a[2]),Math.ceil(a[3]));
 else overlayBounds(view,r,d,a);
 const key=a.join(',');if(key!==lastBounds){lastBounds=key;refresh=true;kd11Output.bounds(a.map(Math.round))}
}
// Pixi extract is synchronous. Native frames are queued asynchronously,
// so retain the offscreen draw commands and replay on demand. This never
// blocks the render thread or copies the screen back to the game process.
const recorded=new WeakMap();
function recordPass(b,start,end,clear,groupStart=0){
 let pass=recorded.get(b);
 if(!pass)recorded.set(b,pass={});
 if(clear||!pass.words){
  pass.words=snapshot(start,end,pass.words);pass.background=null;
 }else if(start!==end){
  // Bound history for mods drawing incrementally without clearing.
  if(pass.words.length>65536){
   pass.background=extractCanvas(new Texture(b));
   pass.words=stream.slice(start,end);
  }else{
   const words=new Float32Array(pass.words.length+end-start);
   words.set(pass.words);words.set(stream.subarray(start,end),pass.words.length);
   pass.words=words;
  }
 }
 pass.masks=groupStart?snapshot(groupStart,pos-34,pass.masks):null;
}
function extractCanvas(t){
 const sources=new Map(),images=new Map(),maps=new Map();
 for(const b of active)sources.set(b.id,b);
 for(const b of uploads)sources.set(b.id,b);
 const root=t.baseTexture;
 // Match KD's red-channel erase and displacement maps on readback.
 // All coordinates in the packet are in logical render-target units.
 function shade(g,b,cmd,first,end,v,k,tint){
  const {width:w,height:h}=g.canvas,dx=b.width/w,dy=b.height/h;
  const pixels=g.getImageData(0,0,w,h),p=pixels.data;
  if(tint)for(let i=0;i<p.length;i+=4){
   if(!p[i+3])continue;
   p[i]*=tint[0];p[i+1]*=tint[1];p[i+2]*=tint[2];
  }
  for(let j=first;j<end;j+=18){
   const src=sources.get(cmd[j+1]);
   if(!src||src===b)continue;
   let map=maps.get(src);
   if(!map){
    let img=raster(src);
    if(!(img instanceof HTMLCanvasElement)){
     const tmp=canvas(img.width,img.height);
     tmp.getContext('2d').drawImage(img,0,0);img=tmp;
    }
    map=img.getContext('2d').getImageData(0,0,img.width,img.height);
    maps.set(src,map);
   }
   const erase=cmd[j+5]===1,data=map.data,copy=erase?null:p.slice();
   const du=v?v[k+16]-v[k+14]:1,dv=v?v[k+17]-v[k+15]:1;
   const ax=v?(v[k+8]-v[k+6])/du:b.width,ay=v?(v[k+9]-v[k+7])/du:0;
   const bx=v?(v[k+10]-v[k+6])/dv:0,by=v?(v[k+11]-v[k+7])/dv:b.height;
   for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i+=4){
    if(erase&&!p[i+3])continue;
    const sx=(x+.5)*dx,sy=(y+.5)*dy;
    const u=cmd[j+2]*sx+cmd[j+3]*sy+cmd[j+4],z=cmd[j+6]*sx+cmd[j+7]*sy+cmd[j+8];
    if(u<cmd[j+10]||u>=cmd[j+12]||z<cmd[j+11]||z>=cmd[j+13])continue;
    const at=4*(Math.floor(z*map.height)*map.width+Math.floor(u*map.width)),a=data[at+3]/255;
    if(!a)continue;
    if(erase){
     p[i+3]*=1-a+data[at]/255*a;
    }else{
     const red=(data[at]/255-.5)*a,green=(data[at+1]/255-.5)*a;
     const l=cmd[j+14]*red+cmd[j+15]*green,m=cmd[j+16]*red+cmd[j+17]*green;
     const xx=Math.round(x+(ax*l+bx*m)/dx),yy=Math.round(y+(ay*l+by*m)/dy);
     if(xx<0||xx>=w||yy<0||yy>=h){p[i+3]=0;continue}
     const offset=(yy*w+xx)*4;
     for(let n=0;n<4;n++)p[i+n]=copy[offset+n];
    }
   }
  }
  g.putImageData(pixels,0,0);
 }
 function raster(b){
  if(images.has(b))return images.get(b);
  const s=b.resource?.source;
  if(s&&!b.region)return s;
  const pass=recorded.get(b);
  // Mask probes frequently request a small fraction of the portrait.
  // Rasterize intermediate layers at the requested sampling density.
  const ratio=b===root||s?1:Math.min(1,Math.max(1,root.realWidth,root.realHeight)*2/Math.max(b.realWidth,b.realHeight));
  const c=canvas(Math.ceil(b.realWidth*ratio),Math.ceil(b.realHeight*ratio));
  images.set(b,c);
  const output=c.getContext('2d',{willReadFrequently:true});
  let scratch;
  let g=output;
  if(b.mipLevel)drawMip(c,s,b.region,b.mipLevel);
  else if(s)g.drawImage(s,...b.region,0,0,b.region[2],b.region[3]);
  if(!pass)return c;
  if(pass.background)g.drawImage(pass.background,0,0,c.width,c.height);
  g.scale(c.width/b.width,c.height/b.height);
  const v=pass.words;
  for(let i=0;i<v.length;){
   const masks=i;
   while(v[i]===7)i+=18;
   if(v[i]!==4)break;
   const k=i;i+=34;
   const src=sources.get(v[k+1]),alpha=v[k+21];
   if(!src||src===b||!alpha)continue;
   const x=v[k+6],y=v[k+7],ax=v[k+8]-x,ay=v[k+9]-y,bx=v[k+10]-x,by=v[k+11]-y;
   const r=v[k+18]/alpha,green=v[k+19]/alpha,blue=v[k+20]/alpha;
   const tint=src!==Texture.WHITE.baseTexture&&(r!==1||green!==1||blue!==1)?[r,green,blue]:null;
   const mode=['source-over','lighter','multiply','screen'][v[k+2]];
   if(masks<k||tint){
    scratch??=canvas(c.width,c.height).getContext('2d',{willReadFrequently:true});
    g=scratch;
    g.setTransform(c.width/b.width,0,0,c.height/b.height,0,0);g.clearRect(0,0,b.width,b.height);
   }
   g.save();
   g.beginPath();g.rect(v[k+22],v[k+23],v[k+24]-v[k+22],v[k+25]-v[k+23]);g.clip();
   g.globalAlpha=Math.min(1,alpha);
   g.globalCompositeOperation=g===output?mode:'source-over';
   if(src===Texture.WHITE.baseTexture){
    g.fillStyle='rgb('+r*255+','+green*255+','+blue*255+')';
    g.beginPath();g.moveTo(x,y);g.lineTo(x+ax,y+ay);g.lineTo(v[k+12],v[k+13]);g.lineTo(x+bx,y+by);g.closePath();g.fill();
   }else{
    const img=raster(src);
    g.imageSmoothingEnabled=!!v[k+3];
    g.transform(ax,ay,bx,by,x,y);
    if(v[k+29]===2)g.transform(0,-1,1,0,0,1);
    const u=v[k+14]*img.width,w=(v[k+16]-v[k+14])*img.width;
    const h=(v[k+17]-v[k+15])*img.height,top=v[k+15]*img.height;
    if(v[k+30]||v[k+31]!==1||v[k+32]!==1||v[k+33]!==1)
     g.filter='hue-rotate('+v[k+30]+'rad) saturate('+v[k+31]+') brightness('+v[k+32]+') contrast('+v[k+33]+')';
    if(w&&h)g.drawImage(img,u,top,w,h,0,0,1,1);
   }
   g.restore();
   if(g!==output){
    shade(g,b,v,masks,k,v,k,tint);
    output.save();output.globalCompositeOperation=mode;output.drawImage(g.canvas,0,0,b.width,b.height);output.restore();
    g=output;
   }
  }
  if(pass.masks?.length)shade(output,b,pass.masks,0,pass.masks.length);
  return c;
 }
 const source=raster(root),f=t.frame,r=root.resolution;
 if(source instanceof HTMLCanvasElement&&!f.x&&!f.y&&f.width===root.width&&f.height===root.height)return source;
 const c=canvas(Math.round(f.width*r),Math.round(f.height*r));
 c.getContext('2d').drawImage(source,f.x*r,f.y*r,c.width,c.height,0,0,c.width,c.height);
 return c;
}
class Renderer{
 constructor(view,opts){
  // Crashes can stop the frame loop. KD appends the report to body and
  // removes it directly, so its visibility must not depend on another draw.
  if(typeof MutationObserver==='function'&&document.body){
   const changed=nodes=>Array.prototype.some.call(nodes,n=>n.id==='kinky-dungeon-crash-report');
   let scheduled=false;
   const queueBounds=()=>{
    if(scheduled)return;
    scheduled=true;
    requestAnimationFrame(()=>{scheduled=false;bounds(view)});
   };
   this.modalObserver=new MutationObserver(records=>{
    if(records.some(r=>r.type!=='attributes'&&(changed(r.addedNodes)||changed(r.removedNodes))))bounds(view);
    else if(records.some(r=>r.target&&r.target!==view))queueBounds();
   });
   this.modalObserver.observe(document.body,{childList:true,subtree:true,attributes:true,
    attributeFilter:['style','class','hidden','open','data-rk-overlay']});
   document.addEventListener?.('scroll',queueBounds,true);
   addEventListener('resize',queueBounds);
  }
  this.view=view;this.resolution=opts.resolution;this.screen=new Rectangle(0,0,2000,1000);
  this.extract={canvas:t=>{
   if(t instanceof Texture)return extractCanvas(t);
   const rt=this.generateTexture(t);
   try{return extractCanvas(rt)}finally{rt.destroy(true)}
  },pixels:t=>{
   const c=this.extract.canvas(t);
   return new Uint8Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer);
  }};
  this.gl={canvas:view};this.context={};this.resize(opts.width,opts.height);
  this.renderTexture={bind:t=>this.bound=t,clear:()=>{
   if(this.bound?.valid){
    const b=this.bound.baseTexture;
    recorded.delete(b);flatTargets.delete(b);b.planeCrop=null;
    bind(b,this.bound.width,this.bound.height,true);
   }
  }};
  this.board=new BaseTexture(null,{target:true,width:2000,height:1000,resolution:outputScale});
 }
 generateTexture(o,opts={}){
  const r=opts.region||o.getLocalBounds(),res=opts.resolution||1;
  const t=o.texture,b=t?.baseTexture;
  if(b?.resource.source&&b.valid&&o.constructor===Sprite&&!o.children.length&&!t.rotate&&!o.mask){
   // Synchronous texture extraction used by mod asset builders at load time.
   const c=canvas(Math.max(1,r.width*res),Math.max(1,r.height*res)),g=c.getContext('2d',{willReadFrequently:true}),f=t.frame,z=t.trim||t.orig;
   const fx=effects(o.filters,baseFX);
   g.scale(res,res);g.filter='saturate('+fx.sat+') brightness('+fx.bright+') contrast('+fx.contrast+')';
   g.globalAlpha=o.alpha*fx.alpha;
   g.drawImage(b.resource.source,f.x*b.resolution,f.y*b.resolution,f.width*b.resolution,f.height*b.resolution,(t.trim?.x||0)-o.anchor.x*t.width-r.x,(t.trim?.y||0)-o.anchor.y*t.height-r.y,z.width,z.height);
   if(fx.r!==1||fx.g!==1||fx.b!==1){const p=g.getImageData(0,0,c.width,c.height);for(let i=0;i<p.data.length;i+=4){p.data[i]*=fx.r;p.data[i+1]*=fx.g;p.data[i+2]*=fx.b}g.putImageData(p,0,0)}
   return Texture.from(c,{resolution:res});
  }
  const rt=RenderTexture.create({width:Math.max(1,r.width),height:Math.max(1,r.height),resolution:res});
  this.render(o,{renderTexture:rt,transform:o.matrix(identity,new Matrix()).invert().translate(-r.x,-r.y)});
  return rt;
 }
 resize(w,h){this.view.width=w*this.resolution;this.view.height=h*this.resolution}
 render(o,{renderTexture:rt,clear=true,transform}={}){
  if(diag.fatal)return;
  const start=performance.now();
  if(rt){
   if(!rt.valid||!(rt.width>0&&rt.height>0)){diag.emptyTargets=(diag.emptyTargets||0)+1;return}
   // The atlas warmer immediately discards these temporary 100x100 targets.
   if(rt.width===100&&rt.height===100&&o instanceof Sprite&&!o.parent&&o.texture?.textureCacheIds.length&&typeof KDLoadingFinishedSet!=='undefined'&&!KDLoadingFinishedSet)return;
   const parent=transform||identity,clip=[0,0,rt.width,rt.height];
   // KD has both per-sprite masks and filters on the whole clothing group.
   // Composite the latter once, after all children have been z-sorted.
   const grouped=!(o instanceof Sprite)&&o.filters?.some(f=>f?.maskSprite&&f.enabled!==false);
   const layer=clear&&!grouped&&!transform?portraitLayer(rt,o):undefined;
   if(flatTargets.delete(rt.baseTexture))rt.baseTexture.planeCrop=null;
   try{
    const begin=pos;
    let target=rt;
    if(grouped){
     const t=this.groupTarget;
     if(!t||t.width!==rt.width||t.height!==rt.height||t.resolution!==rt.resolution){
      t?.destroy(true);
      this.groupTarget=RenderTexture.create({width:rt.width,height:rt.height,resolution:rt.resolution});
     }
     target=this.groupTarget;
    }
    drawingTarget=target.baseTexture;
    bind(drawingTarget,target.width,target.height,grouped||clear);
    traverse(o,parent,1,clip,baseFX,null);
    if(grouped){
     const middle=pos;
     drawingTarget=rt.baseTexture;
     bind(drawingTarget,rt.width,rt.height,clear);
     layerMasks(o,identity,o.worldTransform,target);
     quad(target.baseTexture,identity,identity,0,0,rt.width,rt.height,0,0,1,1,0xffffff,1,clip,baseFX);
     recordPass(rt.baseTexture,begin+7,middle,clear,middle+7);
     diag.groupMasks=(diag.groupMasks||0)+1;
    }else{
     recordPass(rt.baseTexture,begin+7,pos,clear);
     if(layer!==undefined)compact(begin,rt.baseTexture,layer);
    }
   }finally{drawingTarget=false}
  }else{
   if(pending>=2){diag.skipped++;return}
   clock++;
   const clip=[0,0,2000,1000];
   let pass=null;
   if(typeof kdmapboard!=='undefined'&&kdmapboard.parent&&kdmapboard.visible&&kdmapboard.filters?.length){
    const maps=kdmapboard.filters.map(f=>f.uniforms?.lightmap?.baseTexture).filter(b=>b?.sent);
    pass={obj:kdmapboard,b:this.board,fx:effects(kdmapboard.filters,baseFX),light:maps[0]?.id||0,fog:maps[1]?.id||0};
    const begin=pos;
    bind(this.board,2000,1000,true);
    const chain=[];for(let p=kdmapboard.parent;p;p=p.parent)chain.unshift(p);
    let parent=identity;for(const p of chain)parent=p.matrix(parent);
    beginSceneCache(this,true);
    traverse(kdmapboard,parent,1,clip,baseFX,{skip:kdmapboard});
    boardCache(begin,this);
   }
   const startScreen=pos;
   bind(null,2000,1000,true);beginSceneCache(this,false);
   traverse(o,identity,1,clip,baseFX,pass);
   for(const b of uploads)dirty.add(b.id);
   stageCache(startScreen,this);
   if(clock%12===1||(kd11Output.idleFrames&&start>=this.checkBoundsAt)){
    bounds(this.view);this.checkBoundsAt=start+200;
   }
   trimImages(start);if(labels.size)trimLabels();
   if(mipStats.residentBytes>32*1024*1024)for(const b of active){
    if(b.mipLevel&&b.used<clock&&!uploads.has(b))b.dispose();
    if(mipStats.residentBytes<=32*1024*1024)break;
   }
   if(clock%180===0)for(const b of active)if(!b.framebuffer&&clock-b.used>3600){
    if(pages.delete(b))b.destroy();else b.dispose();
   }
   // A clean screen reuses the native backbuffer. Keep ticking gameplay and
   // mods, but don't allocate or send a no-op present across the bridge.
   if(!refresh&&startScreen===0&&pos===7&&!stream[6]&&!release.length&&!uploads.size){
    finishStream();diag.quiet++;diag.ms+=performance.now()-start;return;
   }
   refresh=false;
   for(const id of release){reserve(2);stream[pos++]=2;stream[pos++]=id}
   release=[];
   const queue=[];
   for(const entry of uploads){
    queue.push(upload(entry));
    if(entry.retired){active.delete(entry);entry.sent=false;continue}
    const b=entry.page||entry;b.sent=true;b.dirty=false;active.add(b);
   }
   uploads.clear();
   reserve(1);stream[pos++]=6;
   const bytes=encode();finishStream();
   pending++;diag.stage++;delivery=delivery.then(()=>send(queue,bytes));
  }
  diag.ms+=performance.now()-start;
 }
}
class Ticker{
 constructor(){this.tasks=[];this.FPS=60;this.started=true;this.maxFPS=60}
 add(fn,context){this.tasks.push([fn,context]);return this}
 remove(fn){this.tasks=this.tasks.filter(([f])=>f!==fn);return this}
 start(){if(!this.started)this.last=undefined;this.started=true}stop(){this.started=false}
 tick(t){
  if(!this.started)return;
  // Keep fractional refresh intervals (e.g. 60 Hz on a 144 Hz display).
  // After a stall or rate change start a fresh schedule without catch-up ticks.
  const interval=this.maxFPS>0?1000/this.maxFPS:0;
  if(interval&&this.last!==undefined&&this.interval===interval){
   if(t<this.due-.5)return;
   this.due=(t-this.due>=interval? t:this.due)+interval;
  }else this.due=t+interval;
  this.interval=interval;
  this.deltaMS=t-(this.last??t-16.67);this.last=t;this.FPS=1000/this.deltaMS;
  const measure=diag.measuring&&this===Ticker.shared;
  const start=measure?performance.now():0;
  for(const [fn,context] of this.tasks)fn.call(context,this.deltaMS*.06);
  if(measure){diag.updates++;diag.updateMs+=performance.now()-start}
  // Power management can change the cap *inside* the shared update. Use
  // this frame as the origin, just as the following display tick does.
  const next=this.maxFPS>0?1000/this.maxFPS:0;
  if(this.started&&next!==interval){
   this.interval=next;this.last=t;this.due=t+next;
  }
 }
}
Ticker.shared=new Ticker();
function idleMenu(){
 return typeof KinkyDungeonState!=='undefined'&&KinkyDungeonState==='Game'&&
  typeof KinkyDungeonDrawState!=='undefined'&&
  (KinkyDungeonDrawState==='Inventory'||KinkyDungeonDrawState==='Restart')&&
  typeof KinkyDungeonCurrentTick!=='undefined'&&!refresh&&!pos&&!pending&&
  !uploads.size&&!dirty.size&&!diag.forceFull;
}
// Deep is opt-in. Keep checking for input at display speed, without changing
// either ticker's selected cap or losing elapsed time between callbacks.
function resting(app){
 if(app.stillSince===undefined||!app.ticker.started||release.length||!idleMenu()||
    app.activity!==activity||app.turn!==KinkyDungeonCurrentTick||app.screen!==KinkyDungeonDrawState)return false;
 const now=performance.now();
 return now-app.stillSince>=2000&&now<app.probeAt;
}
function scheduledRender(){
 // Hidden windows have no visible backbuffer. Still flush offscreen commands
 // and resource changes, and force a complete presentation on restoration.
 if(document.hidden&&this.renderer.last&&!pos&&!release.length&&!uploads.size&&!dirty.size&&!diag.forceFull){
  this.stillSince=undefined;refresh=true;diag.hiddenSkips++;return;
 }
 const deep=kd11Output.idleFrames==='deep';
 if(!kd11Output.idleFrames||!idleMenu()||(!deep&&release.length)){
  this.stillSince=undefined;
  return this.render();
 }
 const screen=KinkyDungeonDrawState;
 const now=performance.now();
 if(this.activity!==activity||this.turn!==KinkyDungeonCurrentTick||this.screen!==screen){
  this.activity=activity;this.turn=KinkyDungeonCurrentTick;this.screen=screen;
  this.stillSince=undefined;
 }
 if(!release.length&&this.stillSince!==undefined&&now-this.stillSince>=500&&now<this.probeAt){
  diag.rest++;return;
 }
 // A texture eviction can send a packet without changing a single pixel.
 // For Deep use the damage result so housekeeping doesn't wake both tickers.
 const before=deep?counts.reused:diag.quiet;
 this.render();
 if(before===(deep?counts.reused:diag.quiet))this.stillSince=undefined;
 else{
  this.stillSince??=now;
  this.probeAt=now+(deep&&now-this.stillSince>=2000?200:100);
 }
}
class Application{
 constructor(opts){
  this.stage=new Container();this.view=document.createElement('canvas');this.renderer=new Renderer(this.view,opts);
  this.ticker=new Ticker();
  this.ticker.add(scheduledRender,this);
  if(kd11Output.timing)diag.refreshBounds??=()=>{invalidate();bounds(this.view)};
  const tick=t=>{try{
   if(kd11Output.idleFrames==='deep'&&resting(this)){diag.deepRest++;return}
   Ticker.shared.tick(t);this.ticker.tick(t);
  }catch(e){error(e)}};

   const frame=t=>{requestAnimationFrame(frame);tick(t)};
   requestAnimationFrame(frame);
 }
 render(){this.renderer.render(this.stage)}
 start(){this.ticker.start()}stop(){this.ticker.stop()}
}
window.PIXI={VERSION:'KD11-0.1',Application,Spritesheet,Container,Point,Rectangle,Matrix,Graphics,Sprite,SimplePlane,Texture,RenderTexture,BaseTexture,
 Text,TextStyle,TextMetrics:{measureText:metrics},Ticker,Filter,filters:{OutlineFilter,AdjustmentFilter},Assets,
 Color:class{constructor(v){this.value=color(v)}toNumber(){return this.value}},
 utils:{TextureCache:textures,BaseTextureCache:bases,string2hex:color,hex2string:css,isWebGLSupported:()=>false,isMobile:{any:false},
 path:{toAbsolute:absolute,extname:k=>k.match(/\.[^.\/]+$/)?.[0]||''}},
 settings:{ADAPTER:{fetch:(...a)=>fetch(...a)}},extensions:{add(){}},ExtensionType:{},LoaderParserPriority:{High:1},
 BLEND_MODES:{NORMAL:0,ADD:1,MULTIPLY:2,SCREEN:3},SCALE_MODES:{NEAREST:0,LINEAR:1},MIPMAP_MODES:{ON:1},MSAA_QUALITY:{MEDIUM:4},
 LINE_CAP:{ROUND:'round'},LINE_JOIN:{ROUND:'round',MITER:'miter',BEVEL:'bevel'}};
})();
