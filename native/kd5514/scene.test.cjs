// SPDX-License-Identifier: MPL-2.0
'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const file=path.join(__dirname,'overlay/app/rusted-kinks/scene.js');
const source=fs.readFileSync(file,'utf8');
function runtime(mode='laptop'){
 const box={window:{},kd11Output:{mode},addEventListener(){},fetch(){},
  document:{createElement(){return {getContext:()=>({fillRect(){}})}}}};
 const end=source.lastIndexOf('})();');
 assert(end>0);
 // Expose private functions only in the test VM.
 vm.runInNewContext(source.slice(0,end)+`
 window.lab={Renderer,packedFrame,baseFX,identity,uploads,pages,dirty,flatTargets,currentPlane,planeBox,
   active,trim(now,n){clock=n;trimImages(now);return Array.from(release)},
   markPlane(v,crop){planeBoxes.set(v[1],planeBox(v,0,crop))},
   masks(o,base,t){
    pos=0;drawingTarget=base;
    try{layerMasks(o,identity,identity,t);return Array.from(stream.subarray(0,pos))}
    finally{drawingTarget=false}
   },
   reset(v){pos=0;reserve(v.length);stream.set(v);pos=v.length},
   encode:()=>Array.from(new Float32Array(encode().buffer)),
   board(renderer){boardCache(0,renderer);return pos},
   stage(renderer){stageCache(0,renderer);return Array.from(stream.subarray(0,pos))},
   get queued(){return Array.from(uploads)}
 };`+source.slice(end),box);
 return {...box.window.PIXI,lab:box.window.lab,stats:box.window.KDNative,box};
}
test('the native window yields to the crash report and returns even with no new frames',()=>{
 const {box,lab}=runtime();
 const report={id:'kinky-dungeon-crash-report'},updates=[];
 let change,open=false;
 box.devicePixelRatio=1.25;
 box.kd11Output.bounds=rect=>updates.push(Array.from(rect));
 box.document.body={};
 box.document.getElementById=id=>open&&id===report.id?report:null;
 box.document.querySelectorAll=()=>[];
 box.MutationObserver=class{constructor(fn){change=fn}observe(target){assert.equal(target,box.document.body)}};
 const view={getBoundingClientRect:()=>({x:0,y:0,width:800,height:400})};
 new lab.Renderer(view,{width:2000,height:1000,resolution:1});
 change([{addedNodes:[{id:'other'}],removedNodes:[]}]);assert.equal(updates.length,0);
 open=true;change([{addedNodes:[report],removedNodes:[]}]);
 open=false;change([{addedNodes:[],removedNodes:[report]}]);
 assert.deepEqual(updates,[[0,0,1000,500,0,0,1000,500],[0,0,1000,500]]);
});
test('fractional refresh periods keep the requested rate at common panel refresh rates',()=>{
 const {Ticker}=runtime();
 for(const hz of [60,75,90,120,144,165,240])for(const cap of [15,30,60]){
  const t=new Ticker();t.maxFPS=cap;let n=0;t.add(()=>n++);
  for(let i=0;i<hz*10;i++)t.tick(i*1000/hz);
  assert.equal(n,cap*10,hz+' Hz at '+cap+' FPS');
  t.tick(13000);t.tick(13001);
  assert.equal(n,cap*10+1,'no burst after a stall');
  t.stop();t.tick(13100);t.start();t.tick(13101);
  assert.equal(n,cap*10+2);
 }
});
test('waking in the shared ticker keeps the update and screen tickers aligned',()=>{
 const {Ticker}=runtime();
 for(const hz of [60,90,144,165]){
  let count=0,presented=0,frame=-1;
  const update=new Ticker(),screen=new Ticker();
  update.add(()=>{
   if(++count===10){update.last=screen.last=undefined;screen.maxFPS=update.maxFPS=60}
  });
  update.maxFPS=screen.maxFPS=30;
  screen.add(()=>{assert.notEqual(count,frame);frame=count;presented++});
  for(let i=0;i<hz*3;i++)update.tick(i*1000/hz),screen.tick(i*1000/hz);
  assert.equal(count,presented);
 }
});
function sprite(id,x,y,w=10,h=12){
 return [4,id,0,1,0,0,x,y,x+w,y,x,y+h,x+w,y+h,0,0,1,1,1,.5,.25,1,
         0,0,2000,1000,1,0,1,0,0,1,1,1];
}
const screen=[3,0,2000,1000,0,0,1];
test('compact records keep tint, orientation, blend and target boundaries',()=>{
 const {lab}=runtime();
 const plain=sprite(31,10,20),part=sprite(51,40,70);
 part[2]=2;part[3]=0;part[14]=.25;part[17]=.75;part[29]=7300351;
 const full=[];
 for(const [i,v] of [[4,25],[8,7],[22,5],[28,.75],[29,-1],[30,.22],[31,.5]]){
  const s=sprite(5,35,80);s[i]=v;full.push(...s);
 }
 const crop=[8,55,80,60,160,120,1,16,16,48,48,7,10,...Array(16).fill(0),...plain,9];
 const tail=[3,0,2000,1000,0,0,2,20,8,99,88,2,55,6];
 lab.reset([...crop,...screen,...plain,...part,...full,...tail]);
 assert.deepEqual(Array.from(lab.encode()),Array.from(new Float32Array([
  ...crop,...screen,12,31,12,10,20,20,32,1,.5,.25,1,
  11,51,10,40,70,50,82,.25,0,1,.75,7300351,1,.5,.25,1,...full,...tail
 ])));
});
test('packed sprites share GPU pages and respond to edits, resizing and eviction',()=>{
 const {lab,Texture,BaseTexture,Rectangle,RenderTexture}=runtime();
 const sheet=new BaseTexture({width:2048,height:2048});
 const a=new Texture(sheet,new Rectangle(40,30,72,72));
 const b=new Texture(sheet,new Rectangle(250,800,48,36));
 const load=(t,size=60)=>lab.packedFrame(t,sheet,size,0,0,size);
 const old=load(a),neighbor=load(b);
 assert.equal(old.page,neighbor.page);
 assert(old.x+old.realWidth<=neighbor.x||old.y+old.realHeight<=neighbor.y);
 assert.equal(load(a),old);lab.uploads.clear();
 sheet.update();assert.equal(load(a),old);assert.equal(lab.queued.length,1);
 a.frame.x=45;const moved=load(a);assert.notEqual(moved,old);
 const tiny=load(a,10);assert(tiny.pad>=4);
 lab.pages.delete(tiny.page);tiny.page.destroy();assert.notEqual(load(a).page,tiny.page);
 for(const x of [0,1976])for(const y of [0,1976]){
  a.frame.x=x;a.frame.y=y;
  const edge=load(a),[l,t,w,h]=edge.region;
  assert(l>=0&&t>=0&&l+w<=2048&&t+h<=2048);
  assert.equal(load(a),edge);
  const dx=((edge.offset-4)&4095)-2048,dy=((edge.offset-4)>>12)-2048;
  assert.equal(l+dx,edge.x);assert.equal(t+dy,edge.y);
  assert(edge.offset>=4096&&edge.offset<16777216);
 }
 a.frame.x=-1;assert.equal(load(a),null);
 a.frame.x=2000;assert.equal(load(a),null);
 const mask=RenderTexture.create({width:0,height:0,resolution:.25});
 assert(mask.valid&&mask.width===100);mask.destroy(true);assert(!mask.valid&&!mask.orig);
});
test('only cold GPU copies of complete images expire and rebound copies have a cooldown',()=>{
 const {box,lab,BaseTexture,RenderTexture}=runtime();
 box.KinkyDungeonState='Game';
 box.HTMLImageElement=class Image{
  constructor(){this.width=this.height=this.naturalWidth=this.naturalHeight=1024;this.complete=true;this.src='file:///app/Logo.png'}
 };
 const make=()=>new BaseTexture(new box.HTMLImageElement());
 const a=make(),b=make(),c=make(),d=make();
 b.resource.source.complete=false;
 c.resource.src='blob:demo';
 const rt=RenderTexture.create({width:1024,height:1024}).baseTexture;
 for(const t of [a,b,c,d,rt]){t.sent=true;t.used=1;lab.active.add(t)}
 d.dirty=true;
 assert.equal(lab.trim(5,2).length,0);
 assert.equal(lab.trim(4000,72).length,1);
 assert(!a.sent&&a.valid&&a.resource.source.complete);
 a.sent=true;a.used=90;lab.active.add(a);
 lab.trim(4500,100);
 assert.equal(lab.trim(9800,170).length,1);
 assert.equal(lab.trim(10600,180).length,2);assert(!c.sent);
 assert.equal(lab.trim(60000,1300).length,2);
 assert(a.sent&&b.sent&&d.sent&&rt.sent);
});
test('a replacement plane can reuse only the same active, flat portrait target',()=>{
 const {lab,box,SimplePlane,RenderTexture,Container}=runtime();
 const rt=RenderTexture.create({width:1000,height:1200}),p=new Container();
 const s={rt,matrix:new Float32Array(8),mesh:new SimplePlane(rt,2,2)};
 p.addChild(s.mesh);
 const c={Mesh:p,Submeshes:new Map([['head',s]])},player={};
 Object.assign(box,{KinkyDungeonPlayer:player,KDMAINPORTRAITID:'main',KDSubmeshEditorBuffers:new Set(),
   KDRTActive:new Map([[s.mesh,rt]]),KDCurrentModels:new Map([[player,{Containers:new Map([['main',c]])}]])});
 assert(!lab.currentPlane(s.mesh,rt));
 lab.flatTargets.set(rt.baseTexture,'head');assert(lab.currentPlane(s.mesh,rt));
 const old=s.mesh;s.mesh=new SimplePlane(rt,2,2);p.addChild(s.mesh);
 assert(!lab.currentPlane(old,rt));assert(!lab.currentPlane(s.mesh,rt));
 box.KDRTActive.set(s.mesh,rt);assert(lab.currentPlane(s.mesh,rt));
 box.KDSubmeshEditorBuffers.add('head');assert(!lab.currentPlane(s.mesh,rt));
 box.KDSubmeshEditorBuffers.clear();p.removeChild(s.mesh);assert(!lab.currentPlane(s.mesh,rt));
});
test('premultiplied GPU masks bind only after their render pass, without CPU uploads',()=>{
 const {lab,Sprite,RenderTexture,Texture,BaseTexture}=runtime();
 const t=new Texture(new BaseTexture({width:64,height:64})),o=new Sprite(t);
 const mask=RenderTexture.create({width:64,height:64});
 class EraseFilter{constructor(){this.maskSprite=new Sprite(mask)}}
 const f=new EraseFilter();o.filters=[f];
 assert.equal(lab.masks(o,null,t).length,0);
 mask.baseTexture.sent=true;
 const record=lab.masks(o,null,t);
 assert.equal(record.length,18);assert.equal(record[0],7);
 assert.equal(record[1],mask.baseTexture.id);assert.equal(record[5],1);assert.equal(record[9],1);
 assert.equal(lab.queued.length,0);assert.equal(lab.masks(o,mask.baseTexture,t).length,0);
 f.enabled=false;assert.equal(lab.masks(o,null,t).length,0);
 f.enabled=true;f.maskSprite.texture=t;
 assert.equal(lab.masks(o,null,t)[9],0);assert.equal(lab.queued[0],t.baseTexture);
});
test('dirty resource changes are tracked even through common prefixes and suffixes',()=>{
 const {lab,stats}=runtime(),r={board:{id:9}};
 const a=sprite(1,10,10),b=sprite(2,130,10),c=sprite(3,780,10);
 function run(...args){lab.reset([...screen,...args.flat()]);return lab.stage(r)}
 assert.equal(run(a,c)[6],1);assert.equal(run(a,c)[6],0);
 lab.dirty.add(3);
 assert.equal(run(a,b,c)[6],2);assert.equal(stats.cache.multiple,1);
 assert.equal(run(a,c)[6],2);
 assert.equal(run(a,c)[6],0);
 lab.dirty.add(1);assert.equal(run(a,c)[6],2);
 const big=sprite(1,0,0,2000,1000);
 run(big,c);lab.dirty.add(1);
 assert.equal(run(big,b)[6],1);
 assert.equal(run(big,b)[6],0,'snapshot includes all records after early full redraw');
});
test('portrait damage covers the old and new crop, including mirrored quads',()=>{
 const {lab}=runtime(),r={board:{id:9}};
 const a=sprite(21,10,10,1000,900),b=sprite(22,1010,10,-1000,900);
 a[29]=b[29]=-1;
 function draw(crop){
  lab.reset([...screen,...a,...b]);lab.markPlane(a,crop);lab.markPlane(b,[0,0,.2,.2]);
  return lab.stage(r);
 }
 assert.deepEqual(Array.from(lab.planeBox(b,0,[0,0,.2,.2])),[809,9,1011,191]);
 assert.equal(draw([0,0,.2,.2])[6],1);
 lab.dirty.add(21);
 const packet=draw([.1,.1,.3,.3]);
 assert.equal(packet[6],2);assert.equal(packet.length,45);
 assert(packet[7]<10&&packet[8]<10&&packet[9]>310&&packet[10]>280&&packet[9]<320);
 assert.equal(packet[12],21);
 assert.equal(draw([.1,.1,.3,.3])[6],0);
});
test('map reuse depends on map inputs and repaints the previous position',()=>{
 const {lab}=runtime(),r={board:{id:9}};
 const board=[3,9,2000,1000,2000,1000,1];
 function map(x){
  lab.reset([...board,...sprite(20,x,30,128,100)]);lab.dirty.add(9);
  return lab.board(r);
 }
 function draw(){
  lab.reset([...screen,...sprite(9,0,0,2000,1000)]);
  return lab.stage(r);
 }
 assert(map(300));assert.equal(draw()[6],1);
 lab.dirty.add(77);assert.equal(map(300),0);assert.equal(draw()[6],0);
 lab.dirty.add(20);assert(map(300));assert.equal(draw()[6],2);
 assert(map(330));const result=draw();
 assert.equal(result[6],2);assert(result[7]<300&&result[9]>458);
});
