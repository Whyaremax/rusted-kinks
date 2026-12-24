// SPDX-License-Identifier: MPL-2.0
'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const file=path.join(__dirname,'overlay/app/rusted-kinks/scene.js');
const source=fs.readFileSync(file,'utf8');
test('direct RGBA snapshots survive edits and disposal, and canvas access restores mod control',()=>{
 const {lab,box,stats}=runtime();
 assert.equal(stats.directLighting,false);
 box.ImageData=class{
  constructor(width,height){Object.assign(this,{width,height,data:new Uint8ClampedArray(width*height*4)})}
 };
 let writes=0;
 box.document.createElement=()=>({getContext:()=>({putImageData(){writes++}})});
 box.kd11Output.bc7=true;
 const t=stats.createRGBA(1,1),base=t.texture.baseTexture;
 t.image.data.set([213,43,7,2]);t.commit();
 const entry=lab.upload(base);
 t.image.data.fill(0);t.commit();t.texture.destroy(true);
 const bytes=new Uint8Array(entry.size+4);
 lab.pixels(entry,bytes,4);
 assert.deepEqual([...new Float32Array(bytes.buffer,4,4)],[13,base.id,1,1]);
 assert.deepEqual([...bytes.slice(20)],[213,43,7,2]);
 assert.equal(writes,0);
 const other=stats.createRGBA(1,1),b=other.texture.baseTexture;
 box.kd11Output.bc7=false;
 assert.equal(lab.upload(b).header[0],1);
 const canvas=b.resource.source;
 assert.equal(lab.upload(b).source,canvas);
 other.commit();
 assert.equal(writes,2);
});
function runtime(mode='laptop',idleFrames=false){
 const box={window:{},events:{},kd11Output:{mode,idleFrames,onRefresh:fn=>{box.refresh=fn}},
  addEventListener:(event,fn)=>{box.events[event]=fn},fetch(){},
  document:{createElement(){return {getContext:()=>({fillRect(){},fillText(){},scale(){},measureText(v){return {width:v.length*8}}})}}}};
 const end=source.lastIndexOf('})();');
 assert(end>0);
 // Expose private functions only in the test VM.
 vm.runInNewContext(source.slice(0,end)+`
 window.lab={Renderer,upload,send,sampled,pixels,trimLabels,packedFrame,baseFX,identity,uploads,pages,dirty,flatTargets,currentPlane,planeBox,
   active,trim(now,n){clock=n;trimImages(now);return Array.from(release)},
   markPlane(v,crop){planeBoxes.set(v[1],planeBox(v,0,crop))},
   masks(o,base,t){
    pos=0;drawingTarget=base;
    try{layerMasks(o,identity,identity,t);return Array.from(stream.subarray(0,pos))}
    finally{drawingTarget=false}
   },
   reset(v){pos=0;reserve(v.length);stream.set(v);pos=v.length},
   finish(){finishStream();return stream.length},
   warm(r){pos=7;beginSceneCache(r,false);endSceneCache();return scenes.get(r).stage.flags.length},
   offscreen:()=>Array.from(stream.subarray(0,pos)),
   encode:()=>Array.from(new Float32Array(encode().buffer)),
   board(renderer){boardCache(0,renderer);return pos},
   stage(renderer){stageCache(0,renderer);return Array.from(stream.subarray(0,pos))},
   frame(renderer,root,board=false){
    pos=0;clock++;
    bind(board?renderer.board:null,2000,1000,true);
    beginSceneCache(renderer,board);
    traverse(root,identity,1,[0,0,2000,1000],baseFX,null);
    const ids=[];
    for(const entry of uploads){
     dirty.add(entry.id);ids.push(entry.id);
     const b=entry.page||entry;b.sent=true;b.dirty=false;
    }
    if(board)boardCache(0,renderer);else stageCache(0,renderer);
    const result={words:Array.from(stream.subarray(0,pos)),ids,release};
    uploads.clear();dirty.clear();release=[];
    return result;
   },
   get queued(){return Array.from(uploads)}
 };`+source.slice(end),box);
 return {...box.window.PIXI,lab:box.window.lab,stats:box.window.KDNative,box};
}
test('a mod can warp a four-corner plane, rebuild the grid and edit UVs after cropping',()=>{
 const {lab,RenderTexture,SimplePlane,stats}=runtime();
 const t=RenderTexture.create({width:100,height:100}),plane=new SimplePlane(t,2,2),g=plane.geometry;
 t.baseTexture.sent=true;stats.forceFull=true;
 const frame=()=>lab.frame({},plane).words;
 const verts=g.getBuffer('aVertexPosition');
 verts.data[0]=13;verts.update();
 assert.equal(frame()[7+6],13);
 g.segWidth=20;g.segHeight=28;g.build();
 assert.equal(verts.data.length,20*28*2);
 t.baseTexture.planeCrop=[.2,.2,.4,.4];
 assert.equal((frame().length-7)/34,5*6);
 const uv=g.getBuffer('aTextureCoord');
 uv.data[0]=.25;uv.update();
 const full=frame();
 assert.equal((full.length-7)/34,19*27);
 assert.equal(full[7+14],.25);
});
test('a filtered clothing group renders sorted children and applies the mask once to the group',()=>{
 const {box,lab,Sprite,Texture,Container,RenderTexture,Matrix}=runtime();
 box.performance=performance;
 const renderer=new lab.Renderer({},{width:2000,height:1000,resolution:1});
 const rt=RenderTexture.create({width:128,height:128}),g=new Container();
 const t=Texture.from({width:64,height:64});
 const front=new Sprite(t),back=new Sprite(t),mask=new Sprite(t);
 class EraseFilter{constructor(){this.maskSprite=mask}}
 g.sortableChildren=true;front.zIndex=10;front.tint=0xff0000;back.tint=0x00ff00;
 mask.renderable=false;g.addChild(front,back,mask);g.filters=[new EraseFilter()];
 g.position.set(2,3);back.position.set(7,9);
 assert.equal(back.toGlobal({x:1,y:2}).x,10);
 assert.equal(back.toLocal({x:10,y:11}).y,-1);
 renderer.render(g,{renderTexture:rt,transform:new Matrix().translate(4,5)});
 const v=Array.from(lab.offscreen()),second=7+68;
 assert.equal(v.length,second+7+18+34);
 assert.deepEqual(v.slice(0,2),[3,renderer.groupTarget.baseTexture.id]);
 assert.deepEqual(v.slice(7+6,7+8),[13,17]);
 assert.deepEqual(v.slice(7+18,7+21),[0,1,0]);
 assert.deepEqual(v.slice(41+18,41+21),[1,0,0]);
 assert.deepEqual(v.slice(second,second+2),[3,rt.baseTexture.id]);
 assert.deepEqual(v.slice(second+7,second+9),[7,t.baseTexture.id]);
 assert.deepEqual(v.slice(-34,-32),[4,renderer.groupTarget.baseTexture.id]);
});
test('native assets resolve descriptor aliases, arrays, progress and reloading',async()=>{
 const {box,Assets}=runtime();
 let reads=0;
 box.Image=class {
  set src(v){this.url=v;reads++;this.naturalWidth=16;this.naturalHeight=8;this.onload()}
  get src(){return this.url}
 };
 const progress=[];
 Assets.add(['a','b'],{src:'mod.png'});
 assert.equal(Assets.resolver.resolve('a').src,'mod.png');
 const result=await Assets.load(['a',{src:'b',alias:['c','d']}],x=>progress.push(x));
 assert.deepEqual(progress,[0.5,1]);
 assert.equal(result.a,result.b);
 assert.equal(Assets.get('c'),result.a);
 assert.equal(Assets.get(['b','d']).d,result.a);
 assert.equal(result.a.width,16);
 assert.equal(reads,1);
 await Assets.unload('a');
 assert.equal(Assets.get('d'),undefined);
 assert.equal(result.a.destroyed,true);
 assert.notEqual(await Assets.load('b'),result.a);
 assert.equal(reads,2);
 await assert.rejects(Assets.load({}),/asset URL/);
});
test('native non-atlas JSON returns data and retries after an unavailable file',async()=>{
 const {box,Assets}=runtime();
 let reads=0;
 box.fetch=async()=>({ok:++reads>1,json:async()=>({value:77})});
 await assert.rejects(Assets.load('data.json'),/Missing atlas/);
 assert.equal((await Assets.load({src:'data.json',alias:'data'})).value,77);
 assert.equal(Assets.get('data').value,77);
 await Assets.unload(['data']);
 assert.equal(Assets.get('data.json'),undefined);
});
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
test('native bounds follow mod panels and tooltips without cutting out transparent layout roots',()=>{
 const {box,lab}=runtime(),updates=[],frames=[];
 const view={getBoundingClientRect:()=>({x:10,y:20,width:800,height:400})};
 function node(tagName,left,top,width,height,style={},children=[]){
  return {tagName,children,childElementCount:children.length,
   style:{position:'fixed',visibility:'visible',backgroundColor:'#111',...style},
   matches:s=>s.includes(tagName.toLowerCase()),contains:()=>false,
   getBoundingClientRect:()=>({left,top,width,height,right:left+width,bottom:top+height})};
 }
 const child=node('BUTTON',40,45,60,20);
 const panel=node('DIV',30.3,40.2,200,120,{},[child]);
 const tip=node('DIV',770,390,100,50,{pointerEvents:'none',display:'none'});
 const wrapper=node('DIV',0,0,1000,800,{backgroundColor:'rgba(0, 0, 0, 0)',backgroundImage:'none',
  boxShadow:'none',borderStyle:'none'},[panel,tip]);
 let notify;
 box.document.body={children:[view,{id:'MainCanvas'},wrapper]};
 box.document.getElementById=()=>null;
 box.devicePixelRatio=1.25;
 box.getComputedStyle=el=>el.style;
 box.kd11Output.bounds=rect=>updates.push(Array.from(rect));
 box.MutationObserver=class{constructor(fn){notify=fn}observe(){}};
 box.requestAnimationFrame=fn=>frames.push(fn);
 new lab.Renderer(view,{width:2000,height:1000,resolution:1});
 const update=()=>notify([{type:'attributes',target:panel}]);
 update();update();assert.equal(frames.length,1);frames.shift()();
 assert.deepEqual(updates.at(-1),[13,25,1000,500,25,25,276,176]);
 panel.style.display='none';tip.style.display='block';update();frames.shift()();
 assert.deepEqual(updates.at(-1),[13,25,1000,500,950,462,1000,500]);
 wrapper.style.opacity='0';update();frames.shift()();
 assert.deepEqual(updates.at(-1),[13,25,1000,500]);
 update();frames.shift()();assert.equal(updates.length,3);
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
test('scene storage handles changing sprite counts and drops sustained excess capacity',()=>{
 const {lab}=runtime(),r={board:{id:9}};
 const many=Array.from({length:3000},(_,i)=>sprite(100+i,i%1900,20)).flat();
 const one=sprite(99,400,20);
 function draw(v){lab.reset([...screen,...v]);return lab.stage(r)}
 draw(many);draw([...many,...one]);
 const storage=r.last.buffer;
 draw(many);assert.equal(r.last.buffer,storage);
 assert.equal(r.last.length,many.length);
 assert.equal(draw(many)[6],0);
 draw([...many,...one]);assert.equal(r.last.buffer,storage);
 assert.deepEqual(Array.from(r.last.slice(-34)),one);
 const keys=lab.warm(r),peak=lab.finish();
 assert(keys>=3000);assert(peak>65536);
 draw(one);assert.notEqual(r.last.buffer,storage);
 assert.equal(r.last.byteLength,r.last.buffer.byteLength);
 for(let i=0;i<119;i++){
  assert.equal(lab.warm(r),keys);assert.equal(lab.finish(),peak);
 }
 assert.equal(lab.warm(r),128);
 for(let i=0;i<119;i++)lab.finish();
 assert.equal(lab.finish(),65536);
 assert.equal(draw(one)[6],0);
});
test('a reused board still counts toward peak command storage before it is discarded',()=>{
 const {lab}=runtime(),r={board:{id:9}};
 const map=[3,9,2000,1000,0,0,1,...Array.from({length:2500},()=>sprite(10,20,30)).flat()];
 lab.reset(map);assert.equal(lab.board(r),map.length);
 const peak=lab.finish();
 for(let i=0;i<239;i++){
  lab.reset(map);assert.equal(lab.board(r),0);
  assert.equal(lab.finish(),peak);
 }
 // Check both fields in the final comparison pair.
 for(const k of [1,2]){
  map[map.length-k]=.5;lab.reset(map);
  assert.equal(lab.board(r),map.length);
 }
});
test('partial replay includes warped corners and updates old slots before a full fallback',()=>{
 for(const mode of ['desktop','laptop']){
  const {lab}=runtime(mode),r={board:{id:9}};
  const warped=sprite(11,500,500),mark=sprite(12,10,10),bg=sprite(13,0,0,2000,1000);
  warped[10]=15;warped[11]=14;
  function draw(){lab.reset([...screen,...warped,...mark,...bg]);return lab.stage(r)}
  draw();mark[21]=.5;
  const words=draw();
  assert.equal(words[6],2);assert.equal(words[12],11);
  assert.equal(draw()[6],0);
  mark[21]=.25;bg[21]=.5;
  assert.equal(draw()[6],1);assert.equal(draw()[6],0);
  assert.deepEqual(Array.from(r.last),[...warped,...mark,...bg]);
 }
});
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
 const first=lab.upload(old);
 assert.deepEqual([...first.header],[2,old.id,10,old.id,old.x,old.y,old.realWidth,old.realHeight]);
 assert.equal(first.size,32+4*old.realWidth*old.realHeight);
 old.page.sent=true;
 assert.deepEqual([...lab.upload(neighbor).header],[10,old.id,neighbor.x,neighbor.y,neighbor.realWidth,neighbor.realHeight]);
 assert.equal(lab.upload(old).header[0],10);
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
test('damage storage survives overflow, containment and a bridge across regions',()=>{
 const {lab}=runtime(),r={board:{id:90}};
 const separated=Array.from({length:7},(_,j)=>sprite(j+1,10+40*j,20));
 function run(list){lab.reset([...screen,...list.flat()]);return lab.stage(r)}
 run([]);const scratch=r.damage;
 const packets=run(separated);
 assert.equal(packets[6],2);
 assert.equal(packets.length,6*11+7*34);
 const ids=[];
 for(let i=0;i<packets.length;){
  if(packets[i]===3){i+=11;continue}
  assert.equal(packets[i],4);ids.push(packets[i+1]);i+=34;
 }
 assert.deepEqual(ids.sort(),[1,2,3,4,5,6,7]);
 assert.equal(run(separated)[6],0);
 run([]);
 const merged=run([...separated.slice(0,3),sprite(10,12,20,2,2),sprite(11,15,20,82,8)]);
 assert.deepEqual(Array.from(merged.slice(6,11)),[2,8,18,102,34]);
 assert.equal(merged.length,11+34*5);
 assert.equal(r.damage,scratch);
});
test('inserting labels between animations reuses an unchanged background and honours dirty textures',()=>{
 const {lab}=runtime(),r={board:{id:9}};
 const bg=sprite(7,0,0,2000,1000);
 const draw=(n,extra)=>{
  lab.reset([...screen,...sprite(1,n,10),...(extra?sprite(2,300,110):[]),...bg,...sprite(3,n,300)]);
  return lab.stage(r);
 };
 assert.equal(draw(1,false)[6],1);
 assert.equal(draw(2,true)[6],2);
 assert.equal(draw(3,false)[6],2);
 lab.dirty.add(7);
 assert.equal(draw(4,true)[6],1);
 assert.equal(draw(4,true)[6],0);
});
test('light bounds limit damage until the backing canvas is modified',()=>{
 const {lab,BaseTexture,Sprite,Texture}=runtime(),r={board:{id:90}};
 const b=new BaseTexture({width:280,height:144}),s=new Sprite(new Texture(b));
 s.scale.set(7.5);s.position.set(15,10);
 b.rkLightBounds=[3,5,50,65];
 const a=lab.frame(r,s).words;
 assert.deepEqual(Array.from(a.slice(29,33)),[37.5,47.5,390,497.5]);
 s.position.x+=5;
 const partial=lab.frame(r,s).words;
 assert.deepEqual(Array.from(partial.slice(6,11)),[2,35,45,397,500]);
 b.update();
 assert.equal(lab.frame(r,s).words[6],1);
 assert.equal(b.rkLightBounds,null);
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
test('persistent scene slots match uncached commands through direct edits and resource churn',()=>{
 function fixture(disabled){
  const {lab,Texture,BaseTexture,Sprite,Container,Rectangle,Graphics,filters,stats}=runtime('desktop');
  stats.noSceneCache=disabled;
  const renderer={board:new BaseTexture(null,{target:true,width:2000,height:1000})};
  const root=new Container(),sheet=new BaseTexture({width:2048,height:2048},{scaleMode:0});
  sheet.gameAtlas=true;
  const tex=new Texture(sheet,new Rectangle(55,90,50,43));
  const a=new Sprite(tex),b=new Sprite(Texture.from({width:20,height:32}));
  const c=new Graphics().beginFill(0xabcdef).drawRect(10,15,32,98);
  const mask=new Graphics().beginFill(0).drawRect(0,0,80,80);
  a.x=b.x=10;b.y=24;root.sortableChildren=true;root.addChild(a,b,c);
  return {root,sheet,tex,a,b,c,mask,filters,stats,render:board=>lab.frame(renderer,root,board)};
 }
 const cached=fixture(false),reference=fixture(true);
 function compare(edit){
  if(edit){edit(cached);edit(reference)}
  for(const board of [true,false]){
   const actual=cached.render(board),expected=reference.render(board);
   for(const key of ['words','ids','release'])
    assert.deepEqual(Array.from(actual[key]),Array.from(expected[key]),String(edit)+' '+key);
  }
 }
 for(let n=0;n<5;n++)compare();
 assert(cached.stats.cache.hits>=12);
 for(const edit of [
  x=>x.sheet.update(),x=>x.tex.frame.x++,x=>x.a.anchor.set(.2,.3),
  x=>x.root.scale.set(.3,.7),x=>x.root.rotation=.1,x=>x.b.position.set(21,7),
  x=>x.b.alpha=.3,x=>x.a.tint=0xff0088,x=>x.a.blendMode=2,
  x=>x.c.shapes[0].w++,x=>x.c.shapes[0].x=NaN,x=>x.c.shapes[0].x=1,
  x=>x.c.lineStyle(2.5,0x123456,.4).arc(55,55,30,0,Math.PI),
  x=>x.c.shapes[1].rot+=.002,x=>x.c.shapes[3].tint=0,x=>x.c.alpha=.35,
  x=>x.c.shapes[7].alpha=0,x=>x.c.mask=x.mask,x=>x.c.mask=null,
  x=>x.a.mask=x.mask,x=>x.mask.x++,x=>x.a.mask=null,
  x=>x.b.filters=[new x.filters.AdjustmentFilter({gamma:2})],
  x=>x.b.filters[0].gamma=.7,x=>x.b.filters=null,
  x=>x.b.visible=false,x=>x.a.zIndex=5,x=>x.b.visible=true,
  x=>x.a.visible=false,x=>x.a.visible=true,x=>x.b.texture.baseTexture.dispose(),
  x=>x.tex.packed.page.destroy(),x=>x.sheet.scaleMode=1,x=>x.a.texture=x.b.texture,
  x=>x.root.removeChild(x.c),x=>x.root.addChildAt(x.c,0),x=>x.b.destroy()
 ]){compare(edit);compare()}
 for(let n=0;n<40;n++)compare(x=>x.root.x=n);
 const before=cached.stats.cache.hits;
 for(let n=0;n<18;n++)compare();
 assert(cached.stats.cache.hits>before,'cache warms again after scrolling');
});
test('warm shape runs honor direct edits, culls, replacement slots and texture changes',()=>{
 function fixture(disable){
  const {lab,Texture,BaseTexture,Container,Graphics,filters,stats}=runtime('desktop');
  stats.noSceneCache=disable;
  const renderer={board:new BaseTexture(null,{target:true,width:2000,height:1000})};
  const root=new Container(),arc=new Graphics().lineStyle(2,0,.55).arc(70,90,25,0,Math.PI*2);
  const disc=new Graphics().beginFill(0xffffaa).drawEllipse(90,150,30,30);
  const mask=new Graphics().beginFill(0).drawRect(0,0,200,200);
  const box=new Graphics().beginFill(0x123456).drawRect(60,35,15,15);
  root.addChild(arc,disc);
  return {root,arc,disc,mask,box,filters,stats,white:Texture.WHITE.baseTexture,
   render:board=>lab.frame(renderer,root,board)};
 }
 const cached=fixture(false),reference=fixture(true);
 function compare(edit){
  if(edit){edit(cached);edit(reference)}
  for(const board of [true,false]){
   const actual=cached.render(board),expected=reference.render(board);
   assert.deepEqual(Buffer.from(Float32Array.from(actual.words).buffer),
    Buffer.from(Float32Array.from(expected.words).buffer),String(edit));
   for(const key of ['ids','release'])assert.deepEqual(Array.from(actual[key]),Array.from(expected[key]));
  }
 }
 for(let i=0;i<4;i++)compare();
 assert.equal(cached.stats.cache.shapeHits,2*(48+48));
 for(const edit of [
  x=>x.arc.shapes[47].rot+=.03,x=>x.arc.shapes[0].x++,x=>x.disc.shapes[13].w--,
  x=>x.disc.shapes[4].alpha=.3,x=>x.arc.shapes[12].tint=0x111133,x=>x.root.alpha=.65,
  x=>x.root.scale.set(1.02,.91),x=>x.root.rotation=.02,x=>x.root.position.set(4,2),
  x=>x.arc.blendMode=1,x=>x.white.scaleMode=0,x=>x.white.update(),x=>x.white.dispose(),
  x=>x.disc.mask=x.mask,x=>x.mask.x=90,x=>x.disc.mask=null,
  x=>x.arc.filters=[new x.filters.AdjustmentFilter({gamma:.9})],x=>x.arc.filters=null,
  x=>x.arc.shapes[14].alpha=0,x=>x.arc.shapes[14].alpha=1,
  x=>x.root.addChildAt(x.box,0),x=>x.root.removeChild(x.box),
  x=>x.arc.shapes.length=12,x=>x.arc.shapes.reverse(),x=>x.arc.shapes.pop(),
  x=>x.arc.clear(),x=>x.disc.clear()
 ]){
  compare(edit);for(let k=0;k<4;k++)compare();
 }
 assert.equal(reference.stats.cache.shapeHits,0);
});
test('clean screens omit packets until a refresh, bounds change or release',async()=>{
 const {box,lab,stats,Container}=runtime();
 let width=512;
 const packets=[];
 box.devicePixelRatio=1;box.performance=performance;
 box.document.getElementById=()=>null;box.document.querySelectorAll=()=>[];
 box.kd11Output.bounds=()=>{};
 box.kd11Output.packet=async data=>{packets.push(Array.from(new Float32Array(data.buffer)));return {}};
 const r=new lab.Renderer({getBoundingClientRect:()=>({x:0,y:0,width,height:256})},{resolution:1});
 const root=new Container(),frame=async()=>{r.render(root);await new Promise(setImmediate)};
 await frame();await frame();await frame();
 assert.equal(packets.length,1);assert.equal(stats.quiet,2);
 box.refresh();await frame();assert.equal(packets.length,2);assert.equal(packets[1][6],0);
 width=480;for(let i=0;i<9;i++)await frame();
 assert.equal(packets.length,3);
 r.board.sent=true;r.board.dispose();await frame();
 assert.equal(packets.length,4);assert.deepEqual(packets.at(-1).slice(-3),[2,r.board.id,6]);
 assert.equal(stats.errors.length,0);
});
test('still menus rest between checks while callbacks and immediate invalidations stay live',async()=>{
 const {box,stats,counts,g,frames}=idleFixture(true);
 await frames(70);
 assert(stats.rest>20,stats.errors.join('\n'));assert.equal(counts.updates,70);assert.equal(counts.callbacks,70);
 const sent=stats.stage;
 g.shapes[0].x++;
 await frames(5);
 assert.equal(stats.stage,sent+1,'unannounced edits show on the next probe');
 for(const wake of [box.events.pointermove,box.events.keydown,box.refresh,stats.wake,
    ()=>box.KinkyDungeonCurrentTick++,()=>box.KinkyDungeonDrawState='Restart']){
  await frames(40);
  const prior=stats.rest;
  wake();await frames(3);
  assert.equal(stats.rest,prior);
 }
 await frames(40);
 const rest=stats.rest;
 box.KinkyDungeonDrawState='Game';await frames(60);
 assert.equal(stats.rest,rest);assert.equal(counts.updates,counts.callbacks);
 assert.deepEqual(Array.from(stats.errors),[]);
});
function idleFixture(mode,profile='desktop',step=20){
 const {box,Application,Ticker,stats,Graphics,Texture,RenderTexture}=runtime(profile,mode);
 Texture.WHITE.baseTexture.sent=true;
 let time=0;
 const counts={updates:0,callbacks:0,packets:0,elapsed:0};
 Object.assign(box,{devicePixelRatio:1,performance:{now:()=>time},requestAnimationFrame:fn=>{box.frame=fn},
  KinkyDungeonState:'Game',KinkyDungeonDrawState:'Inventory',KinkyDungeonCurrentTick:1});
 box.document.getElementById=()=>null;box.document.querySelectorAll=()=>[];
 box.kd11Output.bounds=()=>{};box.kd11Output.packet=async()=>{counts.packets++;return {}};
 const app=new Application({resolution:1,width:2000,height:1000});
 app.view.getBoundingClientRect=()=>({x:0,y:0,width:500,height:250});
 const g=new Graphics().beginFill(0xaa12bb).drawRect(30,10,50,50);
 app.stage.addChild(g);
 Ticker.shared.add(()=>{counts.updates++;counts.elapsed+=Ticker.shared.deltaMS});
 app.ticker.add(()=>counts.callbacks++);
 async function frames(n){
  for(let i=0;i<n;i++){time+=step;box.frame(time);await new Promise(setImmediate)}
 }
 return {box,app,stats,g,counts,frames,RenderTexture};
}
test('deep idle paces only still menus, keeps elapsed time and wakes on the next tick',async()=>{
 const {box,app,stats,g,counts,frames}=idleFixture('deep');
 await frames(90);assert.equal(counts.updates,90);
 await frames(60);
 const before={...counts};
 await frames(500);
 assert.equal(counts.updates-before.updates,50);
 assert.equal(counts.callbacks,counts.updates);
 assert.equal(counts.elapsed-before.elapsed,10000);
 assert.equal(counts.packets,before.packets);
 assert(stats.deepRest>=450);
 for(const wake of [box.events.pointerdown,box.events.keydown,box.events.wheel,box.events.touchmove,
    box.refresh,stats.wake,()=>box.KinkyDungeonCurrentTick++,()=>box.KinkyDungeonDrawState='Restart']){
  await frames(150);
  const prior=counts.updates;
  wake();await frames(1);
  assert.equal(counts.updates,prior+1);
  await frames(19);assert.equal(counts.updates,prior+20);
 }
 await frames(150);const packets=counts.packets;
 g.shapes[0].x++;await frames(10);
 assert.equal(counts.packets,packets+1);
 await frames(150);const prior=counts.updates;
 box.KinkyDungeonDrawState='Game';await frames(200);
 assert.equal(counts.updates,prior+200);assert.equal(app.ticker.maxFPS,60);
 assert.deepEqual(Array.from(stats.errors),[]);
});
test('deep idle cooperates with the power profiles and high-refresh caps',async()=>{
 for(const [profile,hz,active] of [['desktop',144,144],['desktop',90,90],['laptop',120,60],['battery',60,30]]){
  const {box,app,stats,counts,frames}=idleFixture('deep',profile,1000/hz);
  Object.assign(box,{PIXI:box.window.PIXI,PIXIapp:app,KDNative:stats,KDModelAtlases:{},
   KDGetModelAtlasURL(){},KDModelResolutionListIndex:1,KDResolutionListIndex:1,KDModelResolution:1,
   KDResolution:1,resolution:1,PIXIWidth:2000,PIXIHeight:1000});
  box.document.hasFocus=()=>true;box.document.readyState='complete';box.kd11Output.fps=hz;
  const wake=box.events.pointermove;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/power.js'),'utf8'),box);
  await frames(4*hz);
  const prior=counts.updates;
  await frames(2*hz);
  assert(counts.updates-prior>=9&&counts.updates-prior<=11,profile);
  assert(stats.deepRest>0);
  const old=counts.updates;
  wake();if(wake!==box.events.pointermove)box.events.pointermove({type:'pointermove'});
  await frames(hz);
  assert(Math.abs(counts.updates-old-active)<=1,profile);
  assert.equal(app.ticker.maxFPS,active);
  assert.deepEqual(Array.from(stats.errors),[]);
 }
});
test('releasing unused textures flushes immediately without a fresh two-second warmup',async()=>{
 const {counts,frames,RenderTexture,stats}=idleFixture('deep');
 await frames(150);
 const sent=counts.packets,updates=counts.updates;
 for(let n=0;n<13;n++){
  const b=RenderTexture.create({width:16,height:16}).baseTexture;
  b.sent=true;b.dispose();
 }
 await frames(1);assert.equal(counts.packets,sent+1);
 await frames(9);assert.equal(counts.updates,updates+1);
 assert.deepEqual(Array.from(stats.errors),[]);
});
test('deep idle never sleeps through animation, target work or other screens',async()=>{
 const {box,app,stats,g,counts,frames,RenderTexture}=idleFixture('deep');
 for(let i=0;i<160;i++){g.shapes[0].x++;await frames(1)}
 assert.equal(counts.updates,160);assert.equal(stats.deepRest,0);
 await frames(150);assert(stats.deepRest>0);
 const sent=counts.packets;
 app.renderer.render(g,{renderTexture:RenderTexture.create({width:128,height:128})});
 await frames(1);assert.equal(counts.packets,sent+1);
 box.KinkyDungeonDrawState='ModScreen';
 const prior=counts.updates;
 await frames(200);assert.equal(counts.updates,prior+200);
 assert.deepEqual(Array.from(stats.errors),[]);
});
test('hidden screens skip scheduled draws but flush targets and present on return',async()=>{
 const {box,app,stats,g,counts,frames,RenderTexture}=idleFixture(false);
 await frames(5);
 const sent=counts.packets;
 box.document.hidden=true;
 for(let i=0;i<50;i++){g.shapes[0].x++;await frames(1)}
 assert.equal(stats.hiddenSkips,50);assert.equal(counts.packets,sent);
 assert.equal(counts.updates,55);assert.equal(counts.callbacks,55);
 app.renderer.render(g,{renderTexture:RenderTexture.create({width:128,height:128})});
 await frames(1);assert.equal(counts.packets,sent+1);
 await frames(5);app.render();await frames(1);
 assert.equal(counts.packets,sent+2);
 box.document.hidden=false;await frames(1);
 assert.equal(counts.packets,sent+3);
 assert.deepEqual(Array.from(stats.errors),[]);
});
test('uploads retain order, bypass BC7 for canvases, and draw last on worker fallback',async()=>{
 const {box,lab,stats}=runtime();
 class Canvas{getContext(){return {drawImage(){},getImageData:(_,y,w,h)=>({data:new Uint8Array(w*h*4).fill(7)})}}}
 box.HTMLCanvasElement=Canvas;box.HTMLImageElement=class {};
 box.document.createElement=()=>new Canvas();
 box.Worker=class{constructor(){throw Error('test fallback')}};
 box.createImageBitmap=async()=>{};box.clearTimeout=clearTimeout;
 box.kd11Output.bc7=true;
 const image=Object.assign(new box.HTMLImageElement(),{naturalWidth:1024,naturalHeight:1024,complete:true});
 const entry=(id,source,n)=>lab.upload({id,resource:{source,src:'test.png'},realWidth:n,realHeight:n});
 const packets=[];
 box.kd11Output.packet=async data=>{packets.push(data);return {}};
 await lab.send([entry(2,image,1024),entry(3,new Canvas(),2)],new Uint8Array(new Float32Array([6]).buffer));
 assert.equal(stats.errors.length,0);assert.equal(stats.workerFallbacks,1);assert.equal(packets.length,2);
 assert.deepEqual(Array.from(new Float32Array(packets[0].buffer,0,4)),[1,2,1024,1024]);
 const data=new Float32Array(packets[1].buffer);
 assert.deepEqual(Array.from(data.slice(0,4)),[13,3,2,2]);assert.equal(data.at(-1),6);
});
test('retired labels reuse only matching pixels and drop stale or externally updated entries',()=>{
 const {Text,lab,stats}=runtime();
 const label=()=>new Text('Moving text',{fill:0xdddddd});
 const first=label(),b=first.texture.baseTexture;
 b.sent=true;first.destroy();
 assert.equal(b.resource.source,null);
 const other=new Text('Moving text',{fill:0xffffff});
 assert.notEqual(other.texture.baseTexture.id,b.id);
 const second=label(),v=second.texture.baseTexture;
 assert.equal(v.id,b.id);assert.equal(v.sent,true);assert.equal(stats.labelHits,1);
 v.update();second.destroy();assert.notEqual(label().texture.baseTexture.id,b.id);
 const fresh=label(),u=fresh.texture.baseTexture;
 u.sent=true;fresh.destroy();lab.trim(0,16);lab.trimLabels();
 assert.notEqual(label().texture.baseTexture.id,u.id);
 assert.deepEqual(Array.from(lab.trim(0,16)),[b.id,u.id]);
});
function mipRuntime(mode='laptop'){
 const rt=runtime(mode);
 rt.box.HTMLCanvasElement=class {};
 rt.box.HTMLImageElement=class {
  constructor(src='/mod.png',w=256,h=256){
   this.width=this.naturalWidth=w;this.height=this.naturalHeight=h;this.src=src;this.complete=true;
  }
 };
 return rt;
}
test('mip selection uses physical size on both axes, reuses a level and invalidates source edits',()=>{
 const {box,Sprite,Texture,lab,stats}=mipRuntime('desktop');
 const t=Texture.from(new box.HTMLImageElement()),base=t.baseTexture,o=new Sprite(t);
 const render=(x,y=x)=>{o.scale.set(x,y);return lab.frame({},o)};
 assert.equal(render(.5).words[8],base.id); // desktop outputs two pixels per logical unit
 assert.equal(render(.125,.5).words[8],base.id);
 const small=render(.125),level=base.mips[2];
 assert.equal(small.words[8],level.id);
 assert.deepEqual([...small.words.slice(13,21)],[0,0,32,0,0,32,32,32]);
 assert.equal(level.realWidth,64);assert.equal(t.width,256);
 assert.equal(render(.1).ids.length,0);assert.equal(stats.mipStats().hits,1);
 assert.equal(render(.25).words[8],base.mips[1].id);
 assert.equal(render(.125).words[8],level.id);
 stats.mipmaps=false;assert.equal(render(.125).words[8],base.id);
 stats.mipmaps=true;const prior=base.mips[1].id;base.update();
 const changed=render(.125);
 assert.notEqual(changed.words[8],level.id);
 assert.deepEqual([...changed.release],[prior,level.id]);
 base.destroy();assert.equal(base.mips,null);
});
test('private mip levels isolate BC7 atlas frames, halve odd sizes and renew shifted or edited slices',()=>{
 const {box,lab,Texture,Rectangle,Sprite}=mipRuntime();
 box.kd11Output.bc7=true;
 const input=new box.HTMLImageElement('/TextureAtlas/models/items.png',1024,1024);
 const b=Texture.from(input).baseTexture,t=new Texture(b,new Rectangle(8,7,129,131));
 const o=new Sprite(t);o.scale.set(.125);
 const calls=[];
 box.document.createElement=()=>({getContext:()=>({
  drawImage(...args){calls.push(args.slice(1))},getImageData:()=>({data:new Uint8Array(17*17*4)})
 })});
 const draw=()=>lab.frame({},o);
 const first=draw(),m=t.slice.baseTexture.mips[3];
 assert.equal(first.words[8],m.id);
 assert.deepEqual([...first.words.slice(21,25)],[0,0,1,1]);
 const entry=lab.upload(m);
 assert.deepEqual([...entry.header],[1,m.id,17,17]);
 lab.pixels(entry,new Uint8Array(entry.size),0);
 assert.deepEqual(calls,[[8,7,129,131,0,0,65,66],[0,0,65,66,0,0,33,33],[0,0,33,33,0,0,17,17]]);
 assert.equal(draw().ids.length,0);
 t.frame.x=141;const moved=draw();assert.notEqual(moved.words[8],m.id);
 assert.deepEqual([...moved.release],[m.id]);
 b.update();assert.notEqual(draw().words[8],moved.words[8]);
});
test('point samples, partial UVs, mask data, live canvases and render targets bypass mipmapping',()=>{
 const {box,Sprite,Texture,Rectangle,RenderTexture,lab}=mipRuntime();
 const check=t=>{
  const o=new Sprite(t);o.scale.set(.125);
  assert.equal(lab.frame({},o).words[8],t.baseTexture.id);
  assert.equal(t.baseTexture.mips,undefined);
 };
 const t=Texture.from(new box.HTMLImageElement()),b=t.baseTexture;
 b.scaleMode=0;check(t);b.scaleMode=1;
 b.exact=true;check(t);b.exact=false;
 check(new Texture(b,new Rectangle(0,0,80,80)));
 check(Texture.from(new box.HTMLImageElement('DisplacementMaps/ribbon.png')));
 check(Texture.from(Object.assign(new box.HTMLCanvasElement(),{width:256,height:256})));
 const rt=RenderTexture.create({width:256,height:256});rt.baseTexture.sent=true;check(rt);
});
test('queued mip uploads survive same-frame replacement until after the old draw',()=>{
 const {box,Sprite,Texture,RenderTexture,lab}=mipRuntime();
 box.performance=performance;
 const renderer=new lab.Renderer({},{width:2000,height:1000,resolution:1});
 const target=RenderTexture.create({width:128,height:128,resolution:2});
 const t=Texture.from(new box.HTMLImageElement()),o=new Sprite(t);o.scale.set(.125);
 renderer.render(o,{renderTexture:target});
 const m=lab.queued[0];assert.equal(m.realWidth,64);
 t.baseTexture.update();renderer.render(o,{renderTexture:target});
 assert.equal(lab.queued.length,2);assert(m.retired);
 assert.equal(lab.offscreen()[8],m.id);
 assert.equal(lab.offscreen()[49],lab.queued[1].id);
 assert.deepEqual([...lab.trim(0,1)],[m.id]);
});
test('a mod switching atlas frames during a pass keeps both the full and reduced uploads intact',()=>{
 const {box,Sprite,Texture,Rectangle,RenderTexture,lab}=mipRuntime();
 box.performance=performance;
 const renderer=new lab.Renderer({},{width:2000,height:1000,resolution:1});
 const target=RenderTexture.create({width:256,height:256});
 const source=new box.HTMLImageElement('/TextureAtlas/models/two.png',512,256);
 const t=new Texture(Texture.from(source).baseTexture,new Rectangle(0,0,256,256)),o=new Sprite(t);
 renderer.render(o,{renderTexture:target});
 o.scale.set(.25);renderer.render(o,{renderTexture:target});
 t.frame.x=256;renderer.render(o,{renderTexture:target});
 const [full,small,next]=lab.queued;
 assert.equal(lab.upload(full).source,source);assert(full.retired&&small.retired);
 assert.equal(full.region[0],0);assert.equal(small.region[0],0);
 assert.equal(next.region[0],256);assert(!next.retired);
});
test('BC7 grows private color slices only, replicating edge texels without changing geometry',()=>{
 const {Texture,Rectangle,box,lab}=runtime();
 box.HTMLCanvasElement=class {};
 box.HTMLImageElement=class {};
 const img=Object.assign(new box.HTMLImageElement(),{width:1024,height:1024,src:'/TextureAtlas/models/test.webp'});
 const parent=Texture.from(img).baseTexture;
 const make=()=>new Texture(parent,new Rectangle(4,5,129,131));
 const plain=lab.sampled(make());
 assert.equal(plain.baseTexture.realWidth,129);assert.equal(plain.baseTexture.realHeight,131);
 box.kd11Output.bc7=true;
 const t=lab.sampled(make()),b=t.baseTexture;
 assert.equal(b.realWidth,132);assert.equal(b.realHeight,132);
 assert.equal(t.width,129);assert.equal(t.height,131);
 assert.equal(t.frame.width,129);assert.equal(t.frame.height,131);
 const data=new Uint32Array(132*132);
 data[130*132+128]=0x10203fff;
 box.document.createElement=()=>({getContext:()=>({
  drawImage(...args){assert.deepEqual(args.slice(1),[4,5,129,131,0,0,129,131])},
  getImageData:()=>({data:new Uint8Array(data.buffer)})
 })});
 const entry=lab.upload(b),out=new Uint8Array(entry.size);
 lab.pixels(entry,out,0);
 const pixels=new Uint32Array(out.buffer,16);
 for(let y=130;y<132;y++)for(let x=128;x<132;x++)assert.equal(pixels[y*132+x],0x10203fff);
 b.exact=true;assert.equal(lab.upload(b).header[0],13);
});
