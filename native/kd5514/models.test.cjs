// SPDX-License-Identifier: MPL-2.0
'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/models.js'),'utf8');
test('MaidGag decorations follow the panel and still allow higher covers',()=>{
 const layers={FrillyPanel:{Name:'FrillyPanel',Layer:'GagFlat',Pri:13,HideWhenOverridden:true}};
 for(const [name,Pri] of Object.entries({FrillyStraps:16,FrillyHardware:14,FrillyHighlights:14}))
  layers[name]={Name:name,Layer:'GagFlat',Pri,TieToLayer:'FrillyPanel'};
 const box={ModelDefs:{MaidGag:{Layers:layers}}};
 const top=cover=>Math.max(cover,...Object.values(layers).filter(l=>!l.NoOverride).map(l=>l.Pri));
 assert.equal(top(0),16);
 vm.runInNewContext(source,box);
 assert.equal(top(0),13);
 assert.equal(top(20),20);
 assert.deepEqual(Object.values(layers).map(l=>l.Pri),[13,16,14,14]);
 layers.FrillyStraps.NoOverride=false;
 delete layers.FrillyHardware.NoOverride;
 layers.FrillyHardware.TieToLayer='Other';
 vm.runInNewContext(source,box);
 assert.equal(layers.FrillyStraps.NoOverride,false);
 assert.equal(layers.FrillyHardware.NoOverride,undefined);
});
test('wardrobe recreates a culled model once and preserves live model state',()=>{
 const actor={},models=new Map(),pose={arms:'Crossed'};
 const box={KDCurrentModels:models,KDGeneratePoseArray:()=>({}),
  ModelContainer:class{
   constructor(Character,Models,Containers,ContainersDrawn,Poses){
    Object.assign(this,{Character,Models,Containers,ContainersDrawn,Poses});
   }
  },
  KDUpdateChar(c){models.get(c).Poses=pose;return models.get(c)}};
 vm.runInNewContext(source,box);
 const first=box.KDUpdateChar(actor);
 assert.equal(first.Character,actor);assert.equal(first.Poses,pose);
 first.Containers.set('portrait',1);
 assert.equal(box.KDUpdateChar(actor),first);
 assert.equal(first.Containers.size,1);
 models.delete(actor);
 const next=box.KDUpdateChar(actor);
 assert.notEqual(next,first);assert.equal(next.Containers.size,0);
 assert.equal(next.Poses,pose);assert.equal(models.size,1);
});
function layerTest(){
 const root={},actor={};
 class Plane{
  constructor(texture,segWidth,segHeight){
   const data=new Float32Array(segWidth*segHeight*2);
   this.texture=texture;this.visible=true;
   this.geometry={segWidth,segHeight,getBuffer:()=>({data,update(){}})};
  }
 }
 Object.assign(root,{scale:{x:-1},addChild(p){p.parent=root;this.last=p}});
 const box={KinkyDungeonPlayer:actor,PIXI:{SimplePlane:Plane},DrawCharacter(){}};
 vm.runInNewContext(source,box);
 const rt={valid:true},mesh=new Plane(rt,2,2);
 root.addChild(mesh);mesh.zIndex=11;
 const cc={pivot:{x:0,y:0},scale:{x:1,y:1}};
 const sub={mesh,container:cc,rt,hash:1};
 const sprite=()=>({parent:cc,visible:true,zIndex:1,anchor:{x:0,y:0},scale:{x:1,y:1},
  texture:{valid:true,frame:{x:0,y:0,width:8,height:8},baseTexture:{revision:1}}});
 const a=sprite(),b=sprite();
 const c={Mesh:root,Submeshes:new Map([['legs',sub]]),SpriteGroups:new Map([['legs',cc]]),
  SpriteList:new Map([['a',a],['b',b]]),SpritesDrawn:new Map([['a',true],['b',true]])};
 const {check,commit,hold}=box.RKModelFrames;
 function finish(){
  check(c,'Mod',true);sub.lhash=sub.hash;commit(c);
 }
 finish();
 return {c,a,b,sub,root,actor,check,hold,finish,sprite,mesh};
}
test('same KD hash invalidates on submitted order, priority, texture and mask changes',()=>{
 const {c,a,b,sub,check,finish,sprite}=layerTest();
 const clean=()=>assert.equal(check(c,'',false),'');
 const changed=()=>{
  assert.equal(check(c,'',false),'Mod');assert.equal(sub.lhash,undefined);
  finish();clean();
 };
 clean();a.zIndex=-3.1;changed();b.zIndex=-3.1;changed();
 c.SpritesDrawn.delete('a');c.SpritesDrawn.set('a',true);changed();
 a.texture.frame.x++;changed();a.texture.baseTexture.revision++;changed();
 a.anchor.x=NaN;changed();
 const m=sprite();m.path='same';sub.container.filters=[{maskSprite:m}];changed();
 m.texture=sprite().texture;changed();
 m.texture.baseTexture.revision++;changed();
 a.texture.rkLoading=true;assert.equal(check(c,'',false),'Load');
 a.texture.rkLoading=false;a.texture.valid=false;changed();
});
test('pending player draw reuses only a previously completed mesh and its own plane pixels',()=>{
 const {c,hold,root,actor,mesh,sub}=layerTest();
 const cold={Mesh:{visible:true}};
 assert.equal(hold(cold,actor),true);assert.equal(cold.Mesh.visible,false);
 assert.equal(hold({Mesh:{}},{}),false);
 mesh.destroyed=true;mesh.parent=null;root.scale.x=1;
 const partial=sub.mesh={visible:true,parent:root};
 assert(hold(c,actor));assert.equal(partial.visible,false);
 assert.equal(root.last.texture,mesh.texture);assert.equal(root.last.zIndex,11);
 assert.equal(root.scale.x,-1);assert.equal(root.visible,true);
 const held=root.last;
 assert(hold(c,actor));assert.equal(root.last,held);
});

function setup(){
 let time=0,calls=0;
 const id='spr_45',actor={};
 const tex={valid:true,baseTexture:{framebuffer:{}}},sprite={texture:tex,visible:true,parent:{},path:'DisplacementMaps/test.png'};
 const target={valid:true},layer={mesh:{},rt:target,lhash:2,hash:2,container:sprite.parent};
 const container={Mesh:{parent:{}},Container:{},SpriteList:new Map([['body',sprite]]),
  Submeshes:new Map([['head',layer]]),SpritesDrawn:new Map()};
 const model={Name:'Head',Filters:{red:1}};
 container.Mesh.visible=true;
 const mc={Character:actor,Models:new Map([['head',model]]),Poses:{Body:true},TempPoses:{},ContainersDrawn:new Map([[id,container]]),
  Containers:new Map([[id,container]]),Update:new Set([id]),ForceUpdate:new Set([id]),Refresh:new Set()};
 const maskKey=sprite.path+'body';
 const box={KinkyDungeonPlayer:{},KinkyDungeonState:'Game',KinkyDungeonDrawState:'Game',KinkyDungeonCurrentTick:1,
  KDCurrentModels:new Map([[actor,mc]]),KDRefreshCharacter:new Map(),KinkyDungeonCheckClothesLoss:false,
  KDSubmeshEditor:false,KDModelResolution:1,KDResolution:1,KDToggles:{},performance:{now:()=>time},CommonTime:()=>time,
  kdTexcache:new Map([[maskKey,tex]]),kdRTcache:new Map([[maskKey,{baseTexture:tex.baseTexture}]]),
  kdTexlastLookup:new Map(),kdRTlastLookup:new Map(),KDForceAllCull:false,KDCullRTList(){},
  kdFilterSprites:new Map([[sprite,[{filter:{maskSprite:sprite,uniformGroup:{uniforms:{}}}}]]]),
  KDPurgeFilterSprites(){box.kdFilterSprites=new Map()},
  UpdateModels(){mc.Models=new Map([['head',model]]);mc.Update.clear()},
  DrawCharacterModels(){calls++;container.SpritesDrawn.set('body',true);return ''}};
 const run=(refresh=false)=>{
  container.SpritesDrawn.clear();
  box.UpdateModels(actor);
  box.DrawCharacterModels(id,mc,30,42,.1,[],container,refresh,false,[]);
  mc.Update.add(id);
  assert(container.SpritesDrawn.has('body'));
  return calls;
 };
 // The game source fingerprints are checked separately in real KD launches.
 vm.runInNewContext(source.replace(/ if\(fingerprint\(update\).*return;/,'')
  .replace('fingerprint(KDCullRTList)===4270897333','true')
  .replace('fingerprint(KDPurgeFilterSprites)===3990430576','true'),box);
 return {box,mc,model,sprite,layer,container,run,maskKey,setTime:t=>{time=t}};
}
test('only stable NPC layers reuse a completed draw',()=>{
 const {run,mc,box,model,container,setTime}=setup();
 assert.equal(run(),1);assert.equal(run(),1);
 assert.equal(container.Mesh.x,30);assert.equal(container.Mesh.y,42);
 model.Filters.red=.5;assert.equal(run(),2);
 mc.Poses.Turn=true;assert.equal(run(),3);
 mc.TempPoses.Special=true;assert.equal(run(),4);
 box.KinkyDungeonCurrentTick++;assert.equal(run(),5);
 assert.equal(run(),5);setTime(251);assert.equal(run(),6);
 assert.equal(box.KDModelReuseStats().hits,2);
});
test('load, invalidation, explicit refresh and external changes bypass reuse',()=>{
 const {run,mc,box,container,layer,sprite}=setup();
 run();assert.equal(run(),1);mc.Update.clear();assert.equal(run(),2);
 assert.equal(run(true),3);container.loadTimeIndex=1;assert.equal(run(),4);
 container.loadTimeIndex=0;assert.equal(run(),5);
 layer.hash++;assert.equal(run(),6);
 sprite.texture.valid=false;assert.equal(run(),7);assert.equal(run(),8);
 sprite.texture.valid=true;layer.lhash=layer.hash;assert.equal(run(),9);
 sprite.parent={};assert.equal(run(),10);
 box.KDModelReuseOff=true;assert.equal(run(),11);assert.equal(run(),12);
});
test('only displayed mask textures with matching targets stay resident',()=>{
 const {box,mc,maskKey,sprite,setTime}=setup();
 box.KDCullRTList(box.kdRTcache);
 assert.equal(box.kdTexlastLookup.get(maskKey),0);
 assert.equal(box.kdRTlastLookup.get(maskKey),0);
 setTime(500);sprite.parent=null;
 box.KDCullRTList(box.kdRTcache);assert.equal(box.kdRTlastLookup.get(maskKey),0);
 setTime(1000);sprite.parent={};mc.ContainersDrawn.clear();
 box.KDCullRTList(box.kdRTcache);assert.equal(box.kdRTlastLookup.get(maskKey),0);
});
test('only a live filter on an active mask survives the periodic purge',()=>{
 for(const invalidate of [
  ({sprite})=>sprite.destroyed=true,
  ({sprite})=>sprite.texture.valid=false,
  ({sprite})=>sprite.parent={},
  ({sprite})=>sprite.path='other.png',
  ({mc})=>mc.Containers.clear(),
  ({container})=>container.Mesh.visible=false,
  ({box})=>box.KDForceAllCull=true,
  ({box,sprite})=>box.kdFilterSprites.get(sprite)[0].filter.uniformGroup=null
 ]){
  const env=setup(),{box,sprite}=env;
  env.mc.ContainersDrawn.clear();
  const list=box.kdFilterSprites.get(sprite);
  box.KDPurgeFilterSprites();assert.equal(box.kdFilterSprites.get(sprite),list);
  invalidate(env);box.KDPurgeFilterSprites();assert.equal(box.kdFilterSprites.size,0);
 }
});
test('unknown draw implementations are left intact',()=>{
 const box={UpdateModels(){},DrawCharacterModels(){}},prev={...box};
 vm.runInNewContext(source,box);
 assert.equal(box.UpdateModels,prev.UpdateModels);
 assert.equal(box.DrawCharacterModels,prev.DrawCharacterModels);
});
