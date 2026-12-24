// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const scripts=['path-light','shadows'].map(n=>new vm.Script(
 fs.readFileSync(require.resolve('./overlay/app/rusted-kinks/'+n+'.js'),'utf8')));
function game(mode='ray'){
 const w=55,h=29,hidden=new Set(),lights=[{x:9,y:10,brightness:6,color:0xffaa55}];
 let sprite,image;
 class Sprite{
  constructor(texture){
   this.texture=texture;
   this.scale={set:v=>{this.s=v}};
   this.position={set:(x,y)=>{this.x=x;this.y=y}};
  }
  removeFromParent(){this.parent=null}
  destroy(){this.destroyed=true}
 }
 const ctx={createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
  putImageData:im=>{image=im}};
 const g=vm.createContext({
  rustedGraphics:{running:{shadows:mode}},KinkyDungeonState:'Game',KinkyDungeonCurrentTick:0,
  KinkyDungeonPlayerEntity:{x:4,y:10},KinkyDungeonGridSizeDisplay:64,
  KinkyDungeonGridWidthDisplay:20,KinkyDungeonGridHeightDisplay:17,
  KinkyDungeonTransparentObjects:'0d',KDLightBlockers:new Map(),
  KDMapExtraData:{VisionGrid:[]},KDMapData:{GridWidth:w,GridHeight:h,Grid:'0'.repeat(w*h)},
  KinkyDungeonMapGet:(x,y)=>g.KDMapData.Grid[y*w+x],
  KinkyDungeonVisionGet:(x,y)=>hidden.has(x+','+y)?0:1,
  kdgameboard:{visible:true,x:0,y:0,addChild:s=>{sprite=s;s.parent=g.kdgameboard}},
  PIXI:{Sprite,SCALE_MODES:{LINEAR:1},Texture:{from:()=>({destroy(){},baseTexture:{update(){}}})}},
  document:{createElement:()=>({getContext:()=>ctx})},
  console:{warn:(message,e)=>{throw e}},
 });
 vm.runInContext('Math.random=()=>{throw Error("no game RNG")}',g);
 scripts.forEach(s=>s.runInContext(g));
 const api=g.RKShadows;
 function set(x,y,c){
  const i=x+y*w,s=g.KDMapData.Grid;
  g.KDMapData.Grid=s.slice(0,i)+c+s.slice(i+1);
 }
 function frame(cx=0,cy=2,actors=[],capture=true){
  if(capture)api.capture({lights,effecttilelights:[]});
  const list=api.begin();
  if(list){list.push(...actors);api.draw(cx,cy)}
  return api.stats();
 }
 function pixel(x,y,ox=.5,oy=.5){
  x-=sprite.x/g.KinkyDungeonGridSizeDisplay;y-=sprite.y/g.KinkyDungeonGridSizeDisplay;
  const i=4*(Math.floor((x+ox)*8)+Math.floor((y+oy)*8)*image.width);
  return Array.from(image.data.slice(i,i+4));
 }
 return {g,api,frame,lights,set,hidden,pixel,get sprite(){return sprite},read:()=>image.data.slice()};
}
for(const mode of ['ray','path']){
 test(mode+' casts along the exposed face of a stock torch wall and stops at obstructions',()=>{
  const a=game(mode),{g,frame,set,hidden,pixel}=a;
  for(let x=3;x<=15;x++)set(x,10,'1');
  const torch={x:9,y:10,y_orig:11,brightness:6,color:0xff4e20};
  function draw(){
   a.api.capture({lights:[],effecttilelights:[torch]});
   return frame(0,2,[],false);
  }
  const first=draw(),left=pixel(8,8),right=pixel(10,8);
  for(const p of [left,right]){
   assert.deepEqual(p.slice(0,3),[255,78,32]);
   assert(p[3]>20&&p[3]>pixel(12,8)[3]);
  }
  assert(pixel(11,9)[0]>0); // floor alongside the torch
  assert.equal(pixel(9,7)[0],0); // opposite side of the wall
  g.KinkyDungeonCurrentTick++;g.KinkyDungeonPlayerEntity.x++;
  assert.equal(draw().rays,first.rays);
  hidden.add('8,10');draw();assert.deepEqual(pixel(8,8),[0,0,0,0]);
  hidden.clear();set(10,11,'D');assert.equal(draw().invalidations,1);
  assert.deepEqual(pixel(11,8),[0,0,0,0]);
  assert.deepEqual(pixel(8,8),left);
  set(10,11,'d');draw();assert.deepEqual(pixel(10,8),right);
  delete torch.y_orig;assert.equal(draw().invalidations,3);
  assert(pixel(11,9)[3]>40); // the centred light casts a shadow here, even with a bounce
 });
 test(mode+' only colours the first opaque receiver and keeps the shadow behind it',()=>{
  const a=game(mode);
  a.set(10,10,'1');a.set(11,10,'1');a.frame();
  assert.deepEqual(a.pixel(10,8).slice(0,3),[255,170,85]);
  assert.deepEqual(a.pixel(11,8),[0,0,0,0]);
  assert(a.pixel(12,8)[3]>40);
 });
}
test('switching native uploads keeps the same light samples and pixels',()=>{
 const t=game('path'),before=t.frame(),pixels=t.read(),first=t.sprite;
 let result;
 t.g.KDNative={directLighting:true,createRGBA(w,h){
  const image={data:new Uint8ClampedArray(w*h*4)};
  return {image,texture:{destroy(){}},commit(){result=image.data.slice()}};
 }};
 assert.equal(t.frame(0,2,[],false).builds,before.builds);
 assert.equal(first.destroyed,true);
 assert.deepEqual(result,pixels);
 t.g.KDNative.directLighting=false;
 assert.equal(t.frame(0,2,[],false).builds,before.builds);
 assert.deepEqual(t.read(),pixels);
});
test('the player and camera move without resetting a torch, including fractional scroll and zoom',()=>{
 const a=game(),{frame,g,set}=a;
 set(11,10,'D');
 const first=frame(),shadow=a.pixel(12,8);
 assert.ok(shadow[3]>60);
 assert.equal(a.sprite.zIndex,-1.5);
 assert.equal(a.sprite.s,8);
 assert.equal(frame(0,2,[],false).uploads,1);
 g.KinkyDungeonPlayerEntity.x++;g.KinkyDungeonCurrentTick++;
 const moved=frame(1);
 assert.equal(moved.builds,1);
 assert.equal(moved.rays,first.rays);
 assert.equal(moved.uploads,first.uploads);
 assert.deepEqual(a.pixel(11,8),shadow);
 g.kdgameboard.x=-25;
 assert.equal(frame(1,2,[],false).rays,first.rays);
 g.KinkyDungeonGridSizeDisplay=48;g.KinkyDungeonGridWidthDisplay=23;
 const old=a.sprite;
 assert.equal(frame(1).builds,1);
 assert(old.destroyed);
 assert.equal(a.sprite.s,6);
 assert.deepEqual(a.pixel(11,8),shadow);
});
test('only lights whose disk changed rebuild, including opaque effects and door state',()=>{
 const a=game(),{frame,g,set,lights}=a;
 lights.push({x:18,y:10,brightness:3});
 frame();const bright=a.pixel(13,8);
 set(11,10,'D');
 assert.equal(frame(0,2,[],false).invalidations,1);
 const shaded=a.pixel(13,8);
 assert(shaded[3]>bright[3]+40);
 set(32,18,'1');assert.equal(frame().invalidations,1);
 set(11,10,'d');assert.equal(frame().invalidations,2);assert.deepEqual(a.pixel(13,8),bright);
 g.KDLightBlockers.set('11,10',true);assert.equal(frame().invalidations,3);
 assert.deepEqual(a.pixel(13,8),shaded);
 g.KDLightBlockers.clear();assert.equal(frame().invalidations,4);
 lights[0].color=0x2299ff;
 assert.equal(frame().invalidations,4);assert.notDeepEqual(a.pixel(9,8),[255,170,85,11]);
 lights[0].brightness=5;assert.equal(frame().invalidations,5);
});
test('invisible sources and receiver tiles do no work until seen, and re-entering reuses traced tiles',()=>{
 const a=game(),{hidden,frame}=a;
 hidden.add('9,10');assert.equal(frame().builds,0);assert.equal(a.sprite,undefined);
 hidden.delete('9,10');hidden.add('10,10');
 const partial=frame();assert.deepEqual(a.pixel(10,8),[0,0,0,0]);
 hidden.clear();const full=frame();assert.equal(full.tiles,partial.tiles+1);
 assert(a.pixel(10,8)[3]>0);
 assert.equal(frame(24).active,0);assert(!a.sprite.visible);
 assert.equal(frame().rays,full.rays);assert(a.sprite.visible);
 hidden.add('9,10');assert.equal(frame().active,0);assert(!a.sprite.visible);
});
test('85 unused turns expire a torch, offscreen obstructions are checked on return, maps never share samples',()=>{
 const a=game(),{frame,g,set}=a;
 const original=frame();
 g.KinkyDungeonCurrentTick=1;frame(25);
 g.KinkyDungeonCurrentTick=84;assert.equal(frame().rays,original.rays);
 g.KinkyDungeonCurrentTick=85;frame(25);set(11,10,'D');
 assert.equal(frame(25).builds,1);
 g.KinkyDungeonCurrentTick=90;assert.equal(frame().invalidations,1);
 g.KinkyDungeonCurrentTick=174;assert.equal(frame(25).cached,1);
 g.KinkyDungeonCurrentTick=175;assert.equal(frame(25).cached,0);
 assert.equal(frame().expired,1);assert.equal(frame().builds,3);
 g.KDMapData={...g.KDMapData};
 assert.equal(frame().builds,4);
 g.KinkyDungeonCurrentTick=0;assert.equal(frame().builds,5);
});
test('visible actors move without retracing the static shadows or leaving stale pixels',()=>{
 const a=game(),{frame}=a;
 const first=frame(),clear=a.read();
 const cast=frame(0,2,[11,10]);
 assert.equal(cast.rays,first.rays);assert.notDeepEqual(a.read(),clear);
 assert.equal(frame(0,2,[12,10]).builds,1);
 frame();assert.deepEqual(a.read(),clear);
});
test('out-of-range actors leave light uploads alone and the filtered bounds include every lit pixel',()=>{
 const a=game('path');
 a.g.KDNative={};
 const first=a.frame();
 const pixels=a.read();
 assert.equal(a.frame(0,2,[19,14]).uploads,first.uploads);
 assert.deepEqual(a.read(),pixels);
 const w=(a.g.KinkyDungeonGridWidthDisplay+1)*8;
 for(const actors of [[11,10],[],[8,10]]){
  a.frame(0,2,actors);
  const [left,top,right,bottom]=a.sprite.texture.baseTexture.rkLightBounds;
  const data=a.read();
  assert.ok(right<w);
  for(let i=0;i<data.length/4;i++)if(data[4*i+3]){
   const x=i%w,y=Math.floor(i/w);
   assert.ok(x>left&&y>top&&x+1<right&&y+1<bottom);
  }
 }
});
test('path mode shares direct samples, caches the bounce, and switching off removes the overlay',()=>{
 const a=game(),{frame,set,api}=a;
 set(11,10,'1');frame();const ray=a.read();
 api.setMode('path');const path=frame();
 assert.equal(path.builds,1);assert.equal(path.bounces,1);assert.notDeepEqual(ray,a.read());
 assert.equal(frame(1).bounces,1);
 api.setMode('off');assert(!a.sprite.visible);assert.equal(frame().rays,path.rays);
 api.setMode('ray');frame();assert(a.read().every((v,i)=>v===ray[i]));
 api.setMode('path');set(11,10,'d');assert.equal(frame().bounces,2);
});
test('equal overlapping lights share work, a second emitter fills the first shadow',()=>{
 const a=game(),{frame,lights,set}=a;
 set(11,10,'1');lights.push({...lights[0]});
 assert.equal(frame().active,1);
 const shadow=a.pixel(12,8);
 lights.push({x:13,y:10,brightness:5,color:0x77afff});
 assert.equal(frame().active,2);
 assert(a.pixel(12,8)[3]<shadow[3]);
});
