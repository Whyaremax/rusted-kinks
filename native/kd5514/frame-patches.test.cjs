// SPDX-License-Identifier: MIT
// Use the unmodified KD bundle as a reference, without distributing it.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const patch=require('./overlay/app/rusted-kinks/frame-patches.cjs');
const {patchBundle}=require('./overlay/app/rusted-kinks/game-source.cjs');
const save=require('./overlay/app/rusted-kinks/save-queue.cjs');
const loader=require('./overlay/app/rusted-kinks/loader.cjs');
const file=process.env.KD_GAME_JS||path.resolve(__dirname,'../../../../resources/app/out/main.js');
const opt=fs.existsSync(file)?{}:{skip:'Set KD_GAME_JS to the KD 5.5.14 bundle'};
const source=opt.skip?'':fs.readFileSync(file,'utf8'),patched=patch(source);
function part(s,name){
 const start=s.indexOf('\nfunction '+name+'(')+1;
 assert.ok(start);
 return s.slice(start,s.indexOf('\n}',start)+2);
}
test('UTF-8 bundle matches sequential patches including autosaves inside DrawGame',opt,()=>{
 const bytes=Buffer.from(source);
 let saved=save(patched);
 const registration=loader.compatPlan(saved);
 assert.equal(registration.length,3);
 for(const [at,end,text] of registration.reverse())
  saved=saved.slice(0,at)+text+saved.slice(end);
 assert.match(saved,/RKModCompat\?\.install\(\)/);
 assert.ok(patchBundle(bytes,false).equals(Buffer.from(saved)));
 assert.ok(patchBundle(bytes,true).equals(Buffer.from(loader(saved))));
 new vm.Script(loader(saved));
 assert.ok(bytes.equals(Buffer.from(source)));
});
test('5.5.14 frame changes are line stable and skip changed implementations',opt,()=>{
 new vm.Script(patched);
 assert.equal(patched.split('\n').length,source.split('\n').length);
 assert.ok(patch(patched)===patched);
 for(const name of ['KDUpdateVision','KinkyDungeonDrawEnemies','KDCullSprites','KDCullSpritesList','KDCullModelContainers','DrawCharacter','KDDraw','KDDrawMap',
   'KinkyDungeonDrawEnemiesHP','KinkyDungeonDrawGame','KDUpdateModelList','ModelDrawLayer','KDCullModelContainerContainer',
   'DrawTextVisKD','FillRectKD','DrawRectKD','FillCircleBarKD','KDGetRestraintsEligible']){
  const fn=part(source,name);
  assert.ok(part(patched,name)!==fn,name);
  const changed='\n'+fn.replace('{','{ /* changed */');
  assert.ok(patch(changed)===changed);
 }
});
test('board cleanup preserves drawn, detached and HUD sprites through live map edits',opt,()=>{
 function run(s){
  const block=part(s,'KinkyDungeonDrawGame').match(/(?:for \(let sprite of kdpixisprites\.entries\(\)\) \{|kdpixisprites\.forEach\(\(sprite,key\)=>\{)[\s\S]*?\.destroy\(\);\n +\}\n +\}(?:\);)?/);
  assert.ok(block);
  const events=[],kdgameboard={removeChild:o=>events.push('remove '+o.id)};
  const kdpixisprites=new Map(),kdprimitiveparams=new Map(),kdSpritesDrawn=new Set(['keep']);
  function put(id,parent){
   kdpixisprites.set(id,{id,parent,filters:[],destroy(){
    assert.equal('filters' in this,false);
    events.push('destroy '+id);
    if(id==='first')put('added',kdgameboard);
   }});
   kdprimitiveparams.set(id,true);
  }
  put('first',kdgameboard);put('hud',{});put('keep',kdgameboard);put('gone',null);
  put('last',kdgameboard);kdpixisprites.set('missing',null);
  vm.runInNewContext(block[0],{kdgameboard,kdpixisprites,kdprimitiveparams,kdSpritesDrawn});
  return [events,[...kdpixisprites.keys()],[...kdprimitiveparams.keys()]];
 }
 const original=run(source);
 assert.deepEqual(original[1],['hud','keep','gone','missing']);
 assert.deepEqual(run(patched),original);
});
test('eligibility retains KD tag order, custom properties and live definition edits',opt,()=>{
 function run(s){
  const g={KinkyDungeonStatsChoice:new Map(),KinkyDungeonNewGame:0,KDGetWillPercent:()=>1,
   geteligrest_lastTagsEnemy:null,geteligrest_lastIgnoreTags:null,geteligrest_lastExtraTags:null,
   geteligrest_lastTags:null,KinkyDungeonRestraintVariants:{}};
  vm.runInNewContext(part(source,'KDGeteligrest_gettags')+'\n'+part(s,'KDGetRestraintsEligible'),g);
  return vm.runInNewContext(`(()=>{
   const enemy={tags:['a','b','c','d','e']};
   const all=[
    {},{b:3,a:7},{d:0},Object.create({c:9}),
    Object.defineProperty({},'e',{value:7}), Object.assign(Object.create(null),{e:4}),
    {other:5}, {a:1e16,b:-1e16,c:12}
   ];
   globalThis.KinkyDungeonRestraints=all.map((enemyTags,i)=>({
    name:'r'+i,weight:2,Group:'g'+i,minLevel:0,allFloors:true,enemyTags,enemyTagsMult:{b:2,d:3}
   }));
   const check=(e=enemy)=>KDGetRestraintsEligible(e,1,'grv',false,null,false,false,false,null,true)
    .map(v=>[v.restraint.name,v.weight]);
   const first=check();
   all[0].c=11;delete all[1].a;all[1].b=7;
   return JSON.stringify([first,check(),check({tags:['c']}),check({tags:['a','b','c','other']})]);
  })()`,g);
 }
 const result=run(source);
 assert.ok(JSON.parse(result)[0].length>=6);
 assert.equal(run(patched),result);
});
test('layer visibility rechecks own poses after edits and mod callbacks',opt,()=>{
 function run(s){
  const poses=Object.assign(Object.create({Inherited:true}),{Idle:false});
  const layer={Name:'body',HidePoses:{Inherited:true},Poses:{Idle:true}},mc={Poses:poses};
  const g={LayerLayer(){poses.Moving=true;return 'body'},KDLayerPropName(){poses.Turn=true;return 'body'}};
  vm.runInNewContext(part(s,'ModelDrawLayer'),g);
  const check=(model={})=>g.ModelDrawLayer(mc,model,layer,poses);
  const results=[check()];
  poses.Inherited=true;results.push(check());
  delete poses.Inherited;delete poses.Idle;results.push(check());
  layer.Poses={Moving:true};layer.HidePrefixPose=['Skip'];results.push(check());
  delete layer.HidePrefixPose;layer.Poses={Turn:true};
  results.push(check({Properties:{}}));
  return results;
 }
 assert.deepEqual(run(source),[true,false,false,true,true]);
 assert.deepEqual(run(patched),run(source));
});
test('character loading keeps an independent sprite copy and culls in insertion order',opt,()=>{
 function run(s){
  const events=[],sprites=new Map();
  for(const name of ['keep','a','b'])sprites.set(name,{name,visible:true,removeFromParent(){events.push(name)}});
  const Container={SpriteList:sprites,SpritesDrawn:new Map([['keep',true]])};
  const draw=part(s,'DrawCharacter'),start=draw.indexOf('let oldSpriteList'),end=draw.indexOf('let ret = stillLoading');
  assert(start>0&&end>start);
  const copy=vm.runInNewContext(draw.slice(start,end)+'oldSpriteList',{Container});
  let time=1;
  const g={KDlastCull:new Map(),KDCurrentModels:new Map(),KDCULLTIME:10,CommonTime:()=>time,KDSpritesToCull:[]};
  vm.runInNewContext(part(s,'KDCullModelContainerContainer'),g);
  const mc={Containers:new Map([['test',Container]])};
  const cull=()=>g.KDCullModelContainerContainer(mc,'test');
  const changed=cull(),hidden=[...sprites.values()].map(v=>v.visible);
  time=3000;
  return [changed,hidden,cull(),cull(),events,[...sprites.keys()],[...copy.keys()],g.KDSpritesToCull.map(v=>v.name)];
 }
 assert.deepEqual(run(patched),run(source));
});
test('primitive checks match KD on changed, missing, inherited and unique fields',opt,()=>{
 for(const name of ['DrawTextVisKD','FillRectKD','DrawRectKD','FillCircleBarKD']){
  function compare(bundle){
   const src=part(bundle,name).split('    if (!sprite || !same)')[0];
   const cache=new Map(),sprites=new Map([[1,{}]]);
   const check=vm.runInNewContext('('+src+'return same;})',{KDAllowText:true,kdprimitiveparams:cache});
   return (old,current)=>{cache.set(1,old);return check(null,sprites,1,current)};
  }
  const vanilla=compare(source),fast=compare(patched);
  assert.doesNotMatch(part(patched,name),/Object\.entries\(/);
  for(const [old,current] of [
   [{X:1},{X:'1'}],[{X:1},{X:2}],[{X:1,Y:2,unique:true},{X:3,Y:4,unique:true}],
   [{Color:'red'},{}],[{},{Color:'red'}],[{Width:0},{Width:false}],
   [Object.create({extra:1}),{}],[{},Object.create({extra:1})],
   [Object.create(null),{}],[Object.defineProperty({},'hiddenKey',{value:1}),{}],
   [{hasOwnProperty:1},{hasOwnProperty:2}],[{Text:'a'},{Text:'b'}]
  ])assert.equal(fast(old,current),vanilla(old,current),name);
 }
});
test('loading overlay waits for either queue, exits on an empty frame',opt,()=>{
 const fn=part(patched,'KinkyDungeonDrawGame');
 const src=fn.slice(0,fn.indexOf('    KDCurrentEnemyTooltip'))+'return true;}';
 const q={KDShowLoading:true,KDAssetsLoading:{},KDAtlasesLoading:{},PIXIWidth:1,PIXIHeight:1,
  TextGet(){},DrawTextFitKD(){},FillRectKD(){},KDBaseWhite:1,KDBaseBlack:0,kdcanvas:{},kdpixisprites:{}};
 vm.runInNewContext(src,q);
 for(const pending of [q.KDAssetsLoading,q.KDAtlasesLoading]){
  pending.Key=true;
  assert.equal(q.KinkyDungeonDrawGame(),undefined);
  assert.equal(q.KDShowLoading,true);
  delete pending.Key;
 }
 assert.equal(q.KinkyDungeonDrawGame(),true);
 assert.equal(q.KDShowLoading,false);
});
test('wardrobe output matches KD across filters, special tabs and mod additions',opt,()=>{
 function run(s){
  const g={KDWardrobeCategories:['a','b'],KDModelList_Categories_viewindex:{},KDModelList_Toplevel_viewindex:{},
   KDModelList_Sublevel_viewindex:{},KinkyDungeonPlayer:{},KDCategoryFilterSpecial:{},KDModelListFilter:'',
   KDWardrobeIsNonRestraint_OrDebug:()=>true,KDWardrobeIsItemVisible:()=>true,KDModelWardrobeTabs:()=>['b'],
   TextGet:s=>s,ModelDefs:{First:{Name:'First',TopLevel:true},Last:{Name:'Last',TopLevel:true,WardrobePriority:4},
     Child:{Name:'Child',Parent2:['Last'],WardrobeItemPriority:4}}};
  vm.runInNewContext(part(s,'KDUpdateModelList'),g);
  const results=[];
  for(const filter of ['','Last','child','','special']){
   if(filter==='special')g.KDCategoryFilterSpecial.b=()=>true;
   g.KDModelListFilter=filter==='special'?'':filter;
   g.KDUpdateModelList();
   results.push([[...g.KDModelList_Toplevel],[...g.KDModelList_Sublevel]]);
   g.ModelDefs.Extra={Name:'Extra',Parent:'Last',WardrobeItemPriority:2};
  }
  return results;
 }
 assert.deepEqual(run(patched),run(source));
});
test('culling hides unused sprites, preserves active ones and expires models in order',opt,()=>{
 function run(s){
  let time=2;
  const events=[],sprites=new Map();
  for(const id of [1,2,3])sprites.set(id,{visible:true,destroy(){events.push(id)}});
  const g={kdSpritesDrawn:new Map([[1,true]]),kdpixisprites:sprites,KDForceAllCull:false,
   KDlastCull:new Map(),CommonTime:()=>time,KDGetCullTime:()=>10,kdprimitiveparams:new Map(),
   KDPurgeSpriteRelatedFilters(){},KDTickRTCache(){events.push('tick')},
   KDModelContainerTimeout:60000,KDModelContainerContainerTimeout:30000,KDCurrentModels:new Map(),
   KDClearContainer(){events.push('trim')},KDClearModel(k){g.KDCurrentModels.delete(k);events.push(k)}};
  for(const [key,t] of [['expired',0],['old',45000],['current',60000]])
   g.KDCurrentModels.set(key,{lastDrawn:t,Containers:new Map([['c',{}]]),ContainersDrawn:new Map(),
    Update:new Set(),ForceUpdate:new Set(),Refresh:new Set(),Mods:new Map(),EndMods:new Map()});
  vm.runInNewContext(['KDCullSprites','KDCullModelContainers'].map(name=>part(s,name)).join('\n'),g);
  g.KDCullSprites();
  events.push(sprites.get(2).visible);
  time=60000;g.KDCullSprites();g.KDCullModelContainers(time,false);
  return [events,[...sprites.keys()],[...g.KDCurrentModels.keys()]];
 }
 assert.deepEqual(run(patched),run(source));
});
test('tooltip bounds match for Latin, CJK and custom names',opt,()=>{
 function run(s,faction,cjk,custom){
  const fn=part(s,'KinkyDungeonDrawEnemiesHP');
  const end=fn.indexOf('FillRectKD(kdcanvas, kdpixisprites, "enemyhovertooltipbg"');
  const slice=fn.slice(fn.lastIndexOf('let flatOff = 0;',end),end);
  assert.ok(end>0&&slice.includes('ttX'));
  return vm.runInNewContext(slice+'JSON.stringify([ttTop,ttBottom,ttW,yboost])',{
    faction,enemy:{Enemy:{name:'A'},CustomName:custom},KinkyDungeonHiddenFactions:new Set(),KinkyDungeonTooltipFactions:[],
    canvasOffsetX:11,canvasOffsetY:10,xx:4,yy:3,CamX:1,CamY:2,yboost:0,KinkyDungeonGridSizeDisplay:80,
    CharacterCheckerHasCJK:()=>cjk,CharacterCheckerGetLength:s=>s.length*2,DrawTextFitKD(){},DrawTextKD(){},
    KDBaseWhite:0,TextGet:x=>x
  });
 }
 for(const f of ['A',null])for(const c of [true,false])for(const n of ['example',null])
  assert.equal(run(source,f,c,n),run(patched,f,c,n));
});
test('flat Pixi planes invalidate on change, replacement, editor and mod update hooks',opt,()=>{
 const start=patched.indexOf('var rkWarpBase=');
 assert.ok(start>0);
 const setup=patched.slice(start,patched.indexOf('\n',start));
 class Buffer{
  constructor(){this._updateID=0;this.data=new Float32Array(8)}
  update(){this._updateID++}
 }
 const g={PIXI:{VERSION:'7.2.1',Buffer},Float32Array,KDSubmeshEditor:false,
  ModelGetMaxMeshWarp(){},KDSubmeshEditorApply(){}};
 vm.runInNewContext(setup,g);
 const b=new Buffer();
 g.rkUpdatePlane(b);
 g.rkUpdatePlane(b);
 assert.equal(b._updateID,1);
 b.data[4]=5;
 g.rkUpdatePlane(b);
 assert.equal(b._updateID,2);
 b.data=b.data.slice();
 g.rkUpdatePlane(b);
 assert.equal(b._updateID,3);
 g.KDSubmeshEditor=true;
 g.rkUpdatePlane(b);
 g.rkUpdatePlane(b);
 assert.equal(b._updateID,5);
 g.KDSubmeshEditor=false;
 b.update=()=>b._updateID++;
 g.rkUpdatePlane(b);
 g.rkUpdatePlane(b);
 assert.equal(b._updateID,7);
});
test('warp check resets for each draw and honors custom pose callbacks',opt,()=>{
 const f=part(patched,'DrawCharacter');
 const guard=f.match(/const rkPoses=.*?;/)[0];
 const expr=f.match(/let MaxWarp = .*?;/)[0];
 const g={MC:{Poses:{Idle:true}},KDSubmeshEditor:false,MeshWarps:{Active:{}},entry:['Layer'],
   ModelGetMaxMeshWarp:()=>'Active',KDSubmeshEditorApply:()=>{}};
 g.rkWarpBase=g.ModelGetMaxMeshWarp;
 g.rkEditBase=g.KDSubmeshEditorApply;
 const draw=()=>vm.runInNewContext('(()=>{'+guard+expr+'return MaxWarp})()',g);
 assert.equal(draw(),'');
 g.MC.Poses.Active=true;
 assert.equal(draw(),'Active');
 delete g.MC.Poses.Active;
 g.ModelGetMaxMeshWarp=()=>'Mod';
 assert.equal(draw(),'Mod');
});
