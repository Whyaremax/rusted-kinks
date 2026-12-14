// SPDX-License-Identifier: MIT
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const test=require('node:test'),assert=require('node:assert/strict');
const patch=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/atlas-lifetime.js'),'utf8');
const functions=['KDCullPreloadedAssets','KDHitModelFolderAtlas','KDTex','KDGetModelAtlasURL','KDGetModelAtlasID'];
// Small stand-in for KD's scheduled sweep. The optional integration test
// below executes the real stock functions with their signature checks.
const stub=`
function KDHitModelFolderAtlas(k){++KDModelAtlasHits[k]}
function KDGetModelAtlasID(){}
function KDGetModelAtlasURL(k){return KDModelAtlases[k]}
function KDTex(){}
function KDCullPreloadedAssets(){
 if(CommonTime()<=KDModelAtlasCacheInterval+KDLastPreloadCullTime)return;
 KDLastPreloadCullTime=CommonTime();
 for(const key of Object.keys(KDModelAtlasHits)){
  const hits=KDModelAtlasHits[key];
  if(hits>0.1)KDModelAtlasHits[key]=Math.max(0.1,hits*(1-KDModelAtlasCachePercent)-0.4);
  else {
   PIXI.Assets.unload(KDModelAtlases[key]);
   delete KDModelAtlasHits[key];
  }
 }
}`;
function fixture(src=stub,enabled=true){
 let now=0;
 const unloaded=[];
 const box={
  CommonTime:()=>now,preloaded:false,KDLastPreloadCullTime:0,
  KDModelAtlasCacheInterval:10000,KDModelAtlasCachePercent:0.1,
  KDAssetsLoading:{},KDAtlasesLoading:{},KDModelAtlasHits:{},KDModelAtlases:{},
  KDModAtlasFolderWhitelist:[],KDModFiles:{},KDModelTexturesToRemove:{},
  KDImageAtlasCache:{},KDAtlasRetryTime:{},KDToggles:{},
  kdpixitex:new Map(),kdpixisprites:new Map(),kdFilterSprites:new Map(),
  KDCurrentModels:new Map(),PIXI:{Assets:{cache:new Map(),unload:url=>unloaded.push(url)}}
 };
 vm.createContext(box);
 vm.runInContext(src,box);
 if(enabled)vm.runInContext(src===stub?patch.replace('if(!hashes.includes(h>>>0))return;',''):patch,box);
 function add(key,hits,mobile=false){
  const url='TextureAtlas/'+(mobile?'mobile/models_mobile_':'models/models_')+key+'_0000.json';
  const image='Models/'+key+'/layer.png';
  box.KDModelAtlases[key]=url;
  box.KDModelAtlasHits[key]=hits;
  box.KDImageAtlasCache[image]=key;
  box.KDModelTexturesToRemove[key]=[image];
  return {url,image};
 }
 function tick(n=1){
  for(let i=0;i<n;i++){
   now+=10001;
   box.KDCullPreloadedAssets();
  }
 }
 return {box,add,tick,unloaded};
}
test('atlas aging leaves KD scheduling and short lifetimes intact',()=>{
 const {box,add,tick,unloaded}=fixture();
 const cold=add('Cold',1);
 const hot=add('Hot',10000,true);
 box.KDCullPreloadedAssets();
 assert.equal(box.RKAtlasStats().passes,0);
 tick(3);
 assert.deepEqual(unloaded,[cold.url]);
 tick(4);
 assert.deepEqual(unloaded,[cold.url]);
 tick();
 assert.deepEqual(unloaded,[cold.url,hot.url]);
 assert.equal(box.RKAtlasStats().capped,1);
});
test('pending atlas or image loads survive long stalls and expire after completion',()=>{
 const {box,add,tick,unloaded}=fixture();
 add('Folder',1);
 delete box.KDModelTexturesToRemove.Folder;
 box.KDAtlasesLoading.Folder=true;
 const {image}=add('Image',1);
 box.KDAssetsLoading[image]=true;
 tick(120);
 assert.equal(unloaded.length,0);
 delete box.KDAtlasesLoading.Folder;
 box.KDModelTexturesToRemove.Folder=[];
 delete box.KDAssetsLoading[image];
 tick(8);
 assert.equal(unloaded.length,2);
});
test('protect retained model layers, linked sheet sprites and masks until detached',()=>{
 const {box,add,tick,unloaded}=fixture();
 const first=add('First',0.1),second=add('Second',0.1),third=add('Third',0.1);
 const a={},b={},c={};
 const sprite=baseTexture=>({texture:{baseTexture},parent:{}});
 box.kdpixitex.set(first.image,{baseTexture:a});
 box.PIXI.Assets.cache.set(second.url,{baseTexture:{},linkedSheets:[{baseTexture:b}]});
 box.PIXI.Assets.cache.set(third.url,{baseTexture:c});
 box.KDCurrentModels.set(1,{Containers:new Map([[1,{SpriteList:new Map([[1,sprite(a)]])}]])});
 box.kdpixisprites.set(1,sprite(b));
 box.kdFilterSprites.set(sprite(c),[]);
 tick(100);
 assert.equal(unloaded.length,0);
 box.KDCurrentModels.clear();
 box.kdpixisprites.clear();
 box.kdFilterSprites.clear();
 tick(8);
 assert.equal(unloaded.length,3);
});
test('custom and preloaded atlas policies stay under KD control',()=>{
 for(const change of [
  b=>b.preloaded=true,
  b=>b.KDTex=()=>false,
  b=>b.KDModelAtlasCachePercent=0.2,
  b=>b.KDModelAtlasCacheInterval=3000,
  b=>b.KDModAtlasFolderWhitelist.First=true,
  b=>b.KDModFiles[b.KDModelAtlases.First]='blob:test',
  b=>b.KDModelAtlases.First='mods/First.json'
 ]){
  const {box,add,tick}=fixture();
  add('First',100);
  change(box);
  tick();
  assert.equal(box.RKAtlasStats().capped,0);
  assert.ok(box.KDModelAtlasHits.First>50);
 }
 const {box}=fixture(stub,false);
 const original=box.KDCullPreloadedAssets;
 vm.runInContext(patch,box);
 assert.equal(box.KDCullPreloadedAssets,original);
});
const stock=process.env.RK_ATLAS_BUNDLE;
test('matched KD 5.5.14 sweeps with active models and idle folders',{skip:!stock},()=>{
 const source=fs.readFileSync(stock,'utf8');
 const defs=functions.map(name=>source.match(new RegExp('^function '+name+'\\([\\s\\S]*?^}', 'm'))[0]).join('\n');
 const power=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/power.js'),'utf8');
 const resolver=power.match(/KDGetModelAtlasURL=function\(folder,mobile\)[\s\S]*?\n \};/)[0];
 const laptop=fixture(defs+'\nconst original=KDGetModelAtlasURL, folders=new Set(["Mobile"]);'+resolver);
 laptop.add('Mobile',10000,true);
 laptop.tick(8);
 assert.equal(laptop.unloaded.length,1);
 for(const enabled of [false,true]){
  const {box,add,tick,unloaded}=fixture(defs,enabled);
  if(enabled)assert.equal(typeof box.RKAtlasStats,'function');
  const idle=[100,1000,10000].map(count=>add('Idle'+count,count));
  add('Equipped',1);
  add('Layer',1);
  const model={Folder:'Equipped',Layers:{inner:{Folder:'Layer'}}};
  box.KDCurrentModels.set(1,{Models:new Map([[1,model]]),Containers:new Map()});
  const releases=[];
  for(let i=1;i<=100;i++){
   tick();
   idle.forEach(({url},j)=>{if(unloaded.includes(url)&&!releases[j])releases[j]=i});
  }
  assert.deepEqual(releases,enabled?[8,8,8]:[32,54,76]);
  assert.equal(unloaded.length,3);
  assert.ok(box.KDModelAtlasHits.Equipped>0&&box.KDModelAtlasHits.Layer>0);
  if(enabled){
   box.KDCurrentModels.clear();
   tick(8);
   assert.equal(unloaded.length,5);
  }
 }
});
