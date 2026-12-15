// SPDX-License-Identifier: MPL-2.0
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/power.js'),'utf8');
function preset(mode,native=false,fps,single=false,Ticker){
 let now=5;
 const listeners={};
 const update=Ticker?Ticker.shared:{last:1,minFPS:10,maxFPS:native?60:0,add(callback){this.tick=callback}};
 const screen=single?update:Ticker?new Ticker():{last:2,minFPS:10,maxFPS:native?60:0};
 const context={
  addEventListener(name,fn){listeners[name]=fn},
  document:{readyState:'complete',currentScript:{dataset:{mode}},hidden:false,hasFocus:()=>true},
  performance:{now:()=>now},
  KinkyDungeonState:'Menu',KinkyDungeonDrawState:'Game',KinkyDungeonCurrentTick:100,
  PIXIapp:{renderer:{resolution:2,resize(...r){this.size=r}},view:{width:4000},ticker:screen},
  PIXI:{VERSION:native?'KD11-0.1':'7.2.1',settings:{},Ticker:{shared:update}},
  KDModelAtlases:{stock:{}},KDGetModelAtlasURL:(name,mobile)=>[name,mobile],
  KDModelResolutionListIndex:2,KDResolutionListIndex:2,KDModelResolution:2,KDResolution:2,resolution:2,
  PIXIWidth:2000,PIXIHeight:1000
 };
 if(native)context.kd11Output={mode,fps};
 vm.runInNewContext(src,context);
 const rates=()=>[update.maxFPS,screen.maxFPS];
 return {context,screen,update,rates,listeners,after(ms){now+=ms;update.tick(now);screen.tick?.(now);return rates()}};
}
test('laptop and battery pace updates during play and wake on input and turns',()=>{
 for(const native of [true,false])for(const mode of ['laptop','battery']){
  const {context,screen,update,rates,listeners,after}=preset(mode,native);
  const active=mode==='laptop'?60:30,idle=mode==='laptop'?30:10,normal=native?60:0;
  assert.deepEqual(after(0),[normal,active]);
  assert.deepEqual(context.PIXIapp.renderer.size,[2000,1000]);
  assert.deepEqual(context.KDGetModelAtlasURL('stock'),['stock',true]);
  assert.deepEqual(context.KDGetModelAtlasURL('stock',false),['stock',false]);
  assert.deepEqual(context.KDGetModelAtlasURL('custom'),['custom',undefined]);
  context.KinkyDungeonState='Game';assert.deepEqual(after(1600),[active,active]);
  assert.deepEqual(after(1290),[active,active]);
  assert.deepEqual(after(11),[idle,idle]);
  listeners.pointermove();assert.deepEqual(rates(),[active,active]);
  if(native)assert.equal(screen.last,mode==='battery'?2:undefined);
  assert.deepEqual(after(1500),[idle,idle]);
  context.KinkyDungeonCurrentTick++;assert.deepEqual(after(20),[active,active]);
  context.document.hidden=true;assert.deepEqual(after(100),[10,10]);
  context.document.hidden=false;listeners.visibilitychange();assert.deepEqual(after(0),[active,active]);
  context.KinkyDungeonState='Menu';assert.deepEqual(after(2500),[normal,active]);
  assert.equal(context.KDPlayPower.wakes,4);
 }
});
test('battery limits ready menus on both clocks and leaves startup and mod loading alone',()=>{
 for(const native of [true,false]){
  const {context,after}=preset('battery',native);
  const normal=native?60:0;
  context.KDLoadingFinished=false;
  assert.deepEqual(after(0),[normal,30]);
  assert.deepEqual(after(1500),[normal,10]);
  context.KDLoadingFinished=true;
  assert.deepEqual(after(0),[10,10]);
  for(const key of ['KDAwaitingModLoad','KDLoading']){
   context[key]=true;assert.deepEqual(after(1),[normal,10]);
   context[key]=false;assert.deepEqual(after(1),[10,10]);
  }
  for(const view of ['ModConfig','Wardrobe','Toggles','Game']){
   context.KinkyDungeonState=view;
   assert.deepEqual(after(1),[30,30]);
   assert.deepEqual(after(1301),[10,10]);
  }
  for(const view of ['GenMap','Intro','ModScreen']){
   context.KinkyDungeonState=view;
   assert.deepEqual(after(1),[normal,30]);
   assert.deepEqual(after(1301),[normal,10]);
  }
 }
});
test('hidden and unfocused games wake immediately even during active play',()=>{
 for(const native of [true,false]){
  const {context,rates,after,listeners}=preset('battery',native);
  context.KinkyDungeonState='Game';
  let focused=true,wakes=0;
  context.KDNative={wake(){wakes++}};
  context.document.hasFocus=()=>focused;
  assert.deepEqual(after(0),[30,30]);
  focused=false;listeners.blur({type:'blur'});assert.deepEqual(rates(),[10,10]);
  focused=true;listeners.focus({type:'focus'});assert.deepEqual(rates(),[30,30]);
  context.document.hidden=true;listeners.visibilitychange({type:'visibilitychange'});
  assert.deepEqual(rates(),[10,10]);
  context.document.hidden=false;listeners.visibilitychange({type:'visibilitychange'});
  assert.deepEqual(rates(),[30,30]);
  for(const type of ['keydown','pointerdown','input','touchend','wheel']){
   assert.deepEqual(after(1301),[10,10]);
   listeners[type]({type});assert.deepEqual(rates(),[30,30]);
  }
  assert.equal(wakes>0,native);
 }
});
test('battery respects mod-selected rates and ticker minimums and restores them outside KD menus',()=>{
 const {context,screen,update,after,listeners,rates}=preset('battery');
 context.KDLoadingFinished=true;
 assert.deepEqual(after(0),[30,30]);
 screen.maxFPS=22;update.maxFPS=24;
 screen.minFPS=12;update.minFPS=20;
 assert.deepEqual(after(1350),[20,12]);
 listeners.pointerdown();assert.deepEqual(rates(),[24,22]);
 assert.deepEqual(after(1350),[20,12]);
 context.KinkyDungeonState='ModScreen';
 assert.deepEqual(after(0),[24,22]);
});
test('battery handles a single shared Pixi ticker without capping the loader',()=>{
 const {context,update,after}=preset('battery',false,0,true);
 assert.deepEqual(after(0),[0,0]);
 context.KDLoadingFinished=true;
 assert.deepEqual(after(1),[30,30]);
 update.maxFPS=20;
 assert.deepEqual(after(1301),[10,10]);
 context.KDAwaitingModLoad=true;
 assert.deepEqual(after(1),[20,20]);
});
test('native battery clocks stay paired through idle and wake and continue delivering elapsed time',()=>{
 const scene=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/scene.js'),'utf8');
 const Ticker=vm.runInNewContext(scene.slice(scene.indexOf('class Ticker{'),scene.indexOf('Ticker.shared=new Ticker();'))+
  '\nTicker.shared=new Ticker();Ticker',{diag:{}});
 const {context,update,screen,after,listeners}=preset('battery',true,60,false,Ticker);
 context.KDLoadingFinished=true;
 let updates=0,frames=0;
 update.add(()=>updates++);
 screen.add(()=>frames++);
 function frame(){
  after(1000/60);
  assert.equal(frames,updates);
 }
 for(let i=0;i<120;i++)frame();
 updates=frames=0;
 for(let i=0;i<600;i++)frame();
 assert.equal(updates,100);
 assert.ok(Math.abs(update.deltaMS-100)<0.01);
 listeners.keydown({type:'keydown'});
 for(let i=0;i<60;i++)frame();
 assert.equal(updates,130);
 assert.ok(Math.abs(update.deltaMS-1000/30)<0.01);
});
test('another mod can set lower caps, even during a session',()=>{
 const {context,screen,update,after}=preset('laptop');
 context.KinkyDungeonState='Game';
 assert.deepEqual(after(1),[60,60]);
 screen.maxFPS=24;update.maxFPS=45;
 assert.deepEqual(after(100),[45,24]);assert.deepEqual(after(1500),[30,24]);
 context.KinkyDungeonState='Menu';assert.deepEqual(after(100),[45,24]);
});
test('native desktop can follow the panel or use a higher explicit cap',()=>{
 for(const n of [0,90,120,144])assert.deepEqual(preset('desktop',true,n).rates(),[n,n]);
 assert.deepEqual(preset('laptop',true,144).after(0),[60,60]);
 assert.deepEqual(preset('desktop',true,999).rates(),[60,60]);
});
test('desktop leaves both clocks, textures and renderer unchanged',()=>{
 for(const native of [true,false]){
  const {context,listeners,update}=preset('desktop',native);
  assert.equal(context.KDPlayPower,undefined);
  assert.equal(context.PIXIapp.renderer.resolution,2);assert.equal(update.tick,undefined);
  assert.deepEqual(context.KDGetModelAtlasURL('stock'),['stock',undefined]);
  assert.equal(Object.keys(listeners).length,0);
 }
});
