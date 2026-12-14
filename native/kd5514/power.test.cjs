// SPDX-License-Identifier: MPL-2.0
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/power.js'),'utf8');
function preset(mode,native=false,fps){
 let now=5;
 const listeners={};
 const update={last:1,minFPS:10,maxFPS:native?60:0,add(callback){this.tick=callback}};
 const screen={last:2,minFPS:10,maxFPS:native?60:0};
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
 return {context,screen,update,rates,listeners,after(ms){now+=ms;update.tick();return rates()}};
}
test('laptop and battery pace updates during play and wake on input and turns',()=>{
 for(const native of [true,false])for(const mode of ['laptop','battery']){
  const {context,screen,update,rates,listeners,after}=preset(mode,native);
  const active=mode==='laptop'?60:30,idle=active/2,normal=native?60:0;
  assert.deepEqual(after(0),[normal,active]);
  assert.deepEqual(context.PIXIapp.renderer.size,[2000,1000]);
  assert.deepEqual(context.KDGetModelAtlasURL('stock'),['stock',true]);
  assert.deepEqual(context.KDGetModelAtlasURL('stock',false),['stock',false]);
  assert.deepEqual(context.KDGetModelAtlasURL('custom'),['custom',undefined]);
  context.KinkyDungeonState='Game';assert.deepEqual(after(1600),[active,active]);
  assert.deepEqual(after(1290),[active,active]);
  assert.deepEqual(after(11),[idle,idle]);
  listeners.pointermove();assert.deepEqual(rates(),[active,active]);
  if(native)assert.equal(screen.last,undefined);
  assert.deepEqual(after(1500),[idle,idle]);
  context.KinkyDungeonCurrentTick++;assert.deepEqual(after(20),[active,active]);
  context.document.hidden=true;assert.deepEqual(after(100),[10,10]);
  context.document.hidden=false;listeners.visibilitychange();assert.deepEqual(after(0),[active,active]);
  context.KinkyDungeonState='Menu';assert.deepEqual(after(2500),[normal,active]);
  assert.equal(context.KDPlayPower.wakes,4);
 }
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
