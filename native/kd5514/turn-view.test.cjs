// SPDX-License-Identifier: MIT
// Read the user's own KD bundle. Only the surrounding game state is simulated.
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const patch=require('./overlay/app/rusted-kinks/frame-patches.cjs');
const script=require.resolve('./overlay/app/rusted-kinks/turn-view.js');
const {changes}=require(script),renderer=fs.readFileSync(script,'utf8');
const file=process.env.KD_GAME_JS||path.resolve(__dirname,'../../../../resources/app/out/main.js');
const opt=fs.existsSync(file)?{}:{skip:'Set KD_GAME_JS to the KD 5.5.14 bundle'};
const source=opt.skip?'':fs.readFileSync(file,'utf8'),patched=patch(source);
function part(s,name){
 const start=s.indexOf('\nfunction '+name+'(')+1;
 assert.ok(start,name);
 return s.slice(start,s.indexOf('\n}',start)+2);
}
function game(enabled=true){
 const player={id:-1,x:15,y:15,player:true};
 const enemies=[[1,11,11],[2,20,20],[3,21,15],[4,32,15],[5,32,16]].map(([id,x,y])=>({
  id,x,y,hp:10,lifetime:10,slow:5,Enemy:{maxhp:10,tags:{doll:id===3}},
 }));
 const g=vm.createContext({
  KinkyDungeonState:'Game',KinkyDungeonPlayerEntity:player,KDPlayer:()=>player,KinkyDungeonSeeAll:false,
  KinkyDungeonGridWidthDisplay:23,KinkyDungeonGridHeightDisplay:13,KDPlayerOffsetX:()=>2,
  KDMapData:{Entities:enemies,GridWidth:41,GridHeight:35,EffectTiles:{},Bullets:[]},
  KDGameData:{MaxVisionDist:4,Party:[{id:'4',faction:'Player'}],Collection:{},NPCRestraints:{}},
  KinkyDungeonFindID:id=>enemies.find(e=>e.id==id),rustedGraphics:{running:{aggressiveTurns:enabled}},
  KDAllied:e=>e.id>=4,KinkyDungeonAggressive:()=>false,
  KDistChebyshev:(x,y)=>Math.max(Math.abs(x),Math.abs(y)),
  KinkyDungeonSendEvent(){},
 });
 vm.runInContext(renderer,g);
 return g;
}
function load(g,...names){
 vm.runInContext(names.map(n=>part(patched,n)).join('\n'),g);
}
function bounds(g){
 const b=g.RKTurnView.stats().bounds;
 return b&&[b.left,b.top,b.right,b.bottom];
}
test('only exact stock functions are patched, once and without moving lines',opt,()=>{
 for(const [name] of changes){
  const before=part(source,name),after=part(patched,name);
  assert.notEqual(before,after,name);
  assert.equal(before.split('\n').length,after.split('\n').length);
  const modified='\n'+before.replace('{','{ /* third-party edit */');
  assert.equal(patch(modified),modified);
  assert.equal(patch('\n'+after),'\n'+after);
 }
});
test('opt-in is independent, follows the player, clips at edges and survives map loads',()=>{
 const g=game(false),api=g.RKTurnView;
 assert.equal(api.stats().enabled,false);
 assert.equal(api.turn(1),null);
 assert.equal(api.setEnabled(true),true);
 assert.equal(api.turn(0),null);
 assert.deepEqual(bounds(g),[10,10,20,20]); // nine visible cells and a one-cell rim
 g.KinkyDungeonPlayerEntity.x=2;
 assert.deepEqual(bounds(g),[0,10,7,20]);
 g.KinkyDungeonPlayerEntity.x=15;
 g.KinkyDungeonGridWidthDisplay=9;
 g.KinkyDungeonGridHeightDisplay=7.5;
 assert.deepEqual(bounds(g),[10,11,18,20]); // player offset and partially visible final row
 g.KinkyDungeonSeeAll=true;
 assert.deepEqual(bounds(g),[8,11,18,20]);
 g.KinkyDungeonSeeAll=false;
 api.sight(g.KDMapData,1,9);
 assert.deepEqual(bounds(g),[13,13,17,17]);
 g.KDMapData={...g.KDMapData};
 g.KDGameData.MaxVisionDist=undefined;
 assert.deepEqual(bounds(g),[8,11,18,20]);
 g.KinkyDungeonGridWidthDisplay=0;
 assert.equal(api.turn(1),null);
 g.KDGameData.MaxVisionDist=4;
 assert.deepEqual(bounds(g),[10,10,20,20]);
 g.KinkyDungeonState='Menu';
 assert.equal(api.turn(1),null);
 vm.runInContext(renderer,g);
 assert.equal(g.RKTurnView,api);
 assert.equal(api.setEnabled(false),false);
});
test('stock local terrain work includes a single distant party cell and keeps the map border',opt,()=>{
 const g=game(),visited=[];
 load(g,'KinkyDungeonUpdateTileEffects');
 g.KDGameData.Party.push({id:4},{id:1},{id:99});
 Object.assign(g,{KinkyDungeonMapGet:()=>'L',KDTileUpdateFunctions:{},KDPeripheralTileEffects(){},
  KDTileUpdateFunctionsLocal:{L:(_,x,y)=>visited.push(x+','+y)}});
 const scan=delta=>{visited.length=0;g.KinkyDungeonUpdateTileEffects(delta);return visited.length};
 assert.equal(scan(1),11*11+1);
 assert.equal(visited.at(-1),'32,15');
 assert.ok(!visited.includes('32,16'));
 assert.equal(new Set(visited).size,visited.length);
 g.KinkyDungeonPlayerEntity.x=1;
 assert.equal(scan(1),6*11+2);
 assert.ok(!visited.includes('0,15'));
 assert.equal(scan(0),39*33);
 g.RKTurnView.setEnabled(false);
 assert.equal(scan(1),39*33);
});
test('buffs, tile lifetimes and applications pause and resume with the view',opt,()=>{
 const g=game(),ticks=[],applications=[],events=[],effects=g.KDMapData.EffectTiles;
 load(g,'KinkyDungeonUpdateBuffs','KDUpdateEffectTiles');
 for(const e of [g.KinkyDungeonPlayerEntity,...g.KDMapData.Entities])
  effects[e.x+','+e.y]={test:{duration:e.id===2?1:5,x:e.x,y:e.y}};
 Object.assign(g,{
  KinkyDungeonSendEvent:name=>events.push(name),KinkyDungeonTickBuffs:e=>ticks.push(e.id),KDUpdatePlayerShield(){},
  KDGetEffectTiles:(x,y)=>effects[x+','+y]||{},KinkyDungeonUpdateSingleEffectTile:(_,e)=>applications.push(e.id),
  KinkyDungeonUpdateSingleEffectTileStandalone(){},
 });
 g.KinkyDungeonUpdateBuffs(1,false);
 g.KDUpdateEffectTiles(1);
 assert.deepEqual(ticks,[-1,1,2,4]);
 assert.deepEqual(applications,ticks);
 assert.deepEqual(events,['tickBuffs']);
 assert.equal(effects['32,15'].test.duration,4);
 assert.equal(effects['32,16'].test.duration,5);
 assert.equal(effects['20,20'],undefined);
 assert.equal(g.RKTurnView.stats().effectsSkipped,2);
 assert.equal(g.RKTurnView.stats().effectsUpdated,4);
 g.KinkyDungeonPlayerEntity.x=17;
 g.KDUpdateEffectTiles(1);
 assert.equal(effects['21,15'].test.duration,4);
 ticks.length=0;
 g.KinkyDungeonUpdateBuffs(1,true);
 assert.deepEqual(ticks,[-1,1,2,3,4,5]);
 g.RKTurnView.setEnabled(false);
 g.KDUpdateEffectTiles(1);
 assert.equal(effects['32,16'].test.duration,4);
});
test('stationary spells sleep outside the view except near the party, moving shots keep flying',opt,()=>{
 const g=game(),ticks=[],collisions=[];
 load(g,'KinkyDungeonUpdateBullets','KinkyDungeonUpdateBulletsCollisions');
 const field=(x,aoe=0,vx=0)=>({x,y:15,vx,vy:0,bullet:{aoe,spell:{},faction:'Player'}});
 g.KDMapData.Bullets=[field(15),field(20),field(21),field(22,2),field(30),field(31,1),field(32),field(34,0,1)];
 Object.assign(g,{
  KinkyDungeonSendEvent(name,d){if(name==='bulletTick'){ticks.push(d.bullet.x);d.cancelMove=true}},
  KinkyDungeonBulletsCheckCollision(b){collisions.push(b.x);return true},
 });
 function run(expected){
  ticks.length=collisions.length=0;
  g.KinkyDungeonUpdateBullets(1,true);
  g.KinkyDungeonUpdateBulletsCollisions(1,false);
  assert.deepEqual(ticks,expected);assert.deepEqual(collisions,expected);
 }
 run([15,20,22,31,32,34]);
 g.KDMapData.Entities[3].x=29;
 run([15,20,22,34]);
 g.RKTurnView.setEnabled(false);
 run([15,20,21,22,30,31,32,34]);
});
test('commander hooks see the whole roster and preserve dormant orders',opt,()=>{
 const g=game(),roles=new Map([[3,'a']]),updates=[];
 load(g,'KDCommanderUpdateRoles','KDCommanderUpdateOrders');
 Object.assign(g,{
  KDCommanderRoles:roles,KDEnemyHasFlag:()=>false,KDGetByWeight:()=>'a',KDGetOrdersList(){},
  KinkyDungeonJailGuard(){},KinkyDungeonLeashingEnemy(){},KDBoundEffects:()=>0,
  KDCommanderOrders:{a:{apply(){},global_before:()=>updates.push('before'),global_after:()=>updates.push('after'),
   maintain:()=>true,update:e=>{updates.push(e.id);return false;}}},
 });
 g.KDCommanderUpdateRoles({delta:1});
 g.KDCommanderUpdateOrders({delta:1});
 assert.deepEqual(updates,['before',1,2,4,'after']);
 assert.deepEqual([...roles.keys()],[3,1,2,4]);
});
test('bounded vision preserves KD fog, illumination and remote reveals without repeating calcVision',opt,()=>{
 function run(original,enabled){
  const g=game(enabled),{GridWidth:w,GridHeight:h}=g.KDMapData;
  vm.runInContext(part(original?source:patched,'KinkyDungeonMakeVisionMap'),g);
  let calculations=0,distances=0;
  const grid=()=>Array(w*h).fill(0);
  Object.assign(g.KDGameData,{NightVision:1,MinVisionDist:2.9,RevealedTiles:{'39,33':3},RevealedFog:{'40,32':2}});
  Object.assign(g.KDMapData,{FogGrid:grid(),FogMemory:grid()});
  Object.assign(g,{
   KinkyDungeonStatsChoice:new Map([['Forgetful',true]]),KinkyDungeonDeaf:false,KDMapExtraData:{},
   KinkyDungeonGetVisionRadius:()=>{calculations++;return 2},KinkyDungeonCheckPath:x=>x!==16,
   KDistChebyshev:(x,y)=>{distances++;return Math.max(Math.abs(x),Math.abs(y))},KDistEuclidean:Math.hypot,
   KinkyDungeonTransparentObjects:'.',KinkyDungeonMapGet:()=>'.',KinkyDungeonBrightnessGet:()=>2,
   KinkyDungeonVisionGet:(x,y)=>g.KDMapExtraData.VisionGrid[x+y*w],
   KinkyDungeonVisionSet:(x,y,v)=>{g.KDMapExtraData.VisionGrid[x+y*w]=v},
   KDLightCropValue:6,KDBaseFogMemory:40,
  });
  g.KinkyDungeonMakeVisionMap(w,h,[{x:15,y:15,brightness:4}],[{x:13,y:14,brightness:2}],1);
  assert.equal(calculations,1);
  assert.equal(g.KDMapExtraData.VisionGrid[39+33*w],1);
  assert.equal(g.KDMapData.FogGrid[40+32*w],1);
  return {bounds:bounds(g),distances,grids:[[...g.KDMapExtraData.VisionGrid],g.KDMapData.FogGrid,g.KDMapData.FogMemory]};
 }
 const stock=run(true,false),off=run(false,false),on=run(false,true);
 assert.deepEqual(off,stock);
 assert.deepEqual(on.grids,stock.grids);
 assert.deepEqual(on.bounds,[12,12,18,18]);
 assert.ok(on.distances<stock.distances/2);
});
test('effect rendering follows the panned camera and still uses KD visibility',opt,()=>{
 const g=game(),drawn=[];
 load(g,'KDDrawEffectTiles');
 for(const x of [2,10,30,31]){
  g.KDMapData.EffectTiles[x+',15']={spark:{name:'spark',x,y:15,priority:1}};
 }
 Object.assign(g,{
  KinkyDungeonGridWidthDisplay:9,KinkyDungeonGridHeightDisplay:9,KinkyDungeonGridSizeDisplay:50,
  KDLastEffTileUpdate:0,CommonTime:()=>100,KinkyDungeonVisionGet:x=>x===31?0:1,KDCanSeeEffectTile:()=>true,
  KDApplyAlpha:()=>1,KDBulletTransparency:false,KDAnimQuantize:()=>0,KinkyDungeonRootDirectory:'',
  kdeffecttileboard:{},kdpixisprites:new Map(),KDDraw:(_a,_b,id)=>drawn.push(id),
 });
 g.KDDrawEffectTiles(0,0,25,11);
 assert.deepEqual(drawn,['30,15_spark']);
 g.KDDrawEffectTiles(0,0,1,11);
 assert.deepEqual(drawn,['30,15_spark','2,15_spark']);
 assert.deepEqual(bounds(g),[10,10,18,20]);
});
test('stock ally and enemy turns, including a stock path search around a dormant blocker',opt,()=>{
 const g=game(),roster=g.KDMapData.Entities,loops=[],events=[],dialogue=[],warnings=[];
 load(g,'KinkyDungeonUpdateEnemies','KinkyDungeonFindPath','KinkyDungeonGetPath');
 const noop=()=>{},zero=()=>0,empty=()=>[];
 const at=(x,y)=>roster.find(e=>e.x===x&&e.y===y);
 Object.assign(g,{
  KinkyDungeonFlags:new Map(),KDIsTimeImmune:zero,KinkyDungeonLeashingEnemy:noop,KinkyDungeonJailGuard:noop,
  KinkyDungeonUpdateDialogue:e=>dialogue.push(e.id),KDGetAltType:noop,MiniGameKinkyDungeonLevel:1,
  KinkyDungeonTilesGet:noop,KinkyDungeonFindMaster:()=>({}),KinkyDungeonTickFlagsEnemy:noop,
  KDEntityRestraintMetadata:new Map(),KDUpdateRestraintMetadata:noop,KDHelpless:zero,
  KDEnemyStruggleTurn:noop,KDNPCStruggleThreshMult:zero,KDEnemyDecayBindStun:noop,
  KDEntityMaxBuffedStat:zero,KDGetMaxShield:zero,KDBoundEffects:zero,KDGetMaxBlock:zero,KDGetMaxDodge:zero,
  KinkyDungeonEnemyCheckHP:zero,KinkyDungeonAngel:noop,KinkyDungeonNearestPlayer:g.KDPlayer,AIData:{},
  KinkyDungeonSetEnemyFlag:noop,KinkyDungeonHandleTilesEnemy:noop,KinkyDungeonIsStunned:zero,
  KinkyDungeonIsDisabled:zero,performance,KinkyDungeonAllWeapon:empty,KinkyDungeonAllConsumable:empty,
  KDMaintainEnemyAction:noop,KDCanIdleFidget:zero,KDDebug:false,KDEnemySoundDecay:noop,KDEnemyChangeSprint:noop,
  KDUpdatePersistentNPC:noop,KDGetFaction:()=>'',KinkyDungeonTorsoGrabCD:0,KDMaxAlertTimer:10,
  KDCheckVulnerableBackstab:e=>warnings.push(e.id),KinkyDungeonHandleJailSpawns:noop,KinkyDungeonHandleWanderingSpawns:noop,
  KinkyDungeonSendEvent:(name,{enemy})=>{if(name==='beforeEnemyLoop')events.push(enemy.id)},
  KinkyDungeonMovableTilesSmartEnemy:'.D',KinkyDungeonMovableTilesEnemy:'.',KinkyDungeonGroundTiles:'.',
  KinkyDungeonMapGet:(x,y)=>x>0&&x<40&&y>0&&y<34?'.':'#',KDistEuclideanApprox:Math.hypot,
  KinkyDungeonEnemyAt:at,KinkyDungeonNoEnemyExceptSub:(x,y)=>!at(x,y),KDPathfindingCacheFails:0,
  KDEffectTileTagsLoc:noop,KDTileSlows:zero,
  // Exercise KD's own path search inside the AI callback. The follower starts
  // outside the active box and cannot walk through a sleeping enemy.
  KinkyDungeonEnemyLoop(e,p){
   loops.push(e.id);
   assert.equal(g.KDMapData.Entities,roster);
   if(e.id===4)e.path=g.KinkyDungeonFindPath(e.x,e.y,p.x,p.y,true,false,false,'.',false,false,false,e);
   return {idle:true};
  },
 });
 g.KinkyDungeonUpdateEnemies(1,true);
 g.KinkyDungeonUpdateEnemies(1,false);
 assert.deepEqual(loops,[4,1,2]);
 assert.deepEqual(events,loops);
 assert.deepEqual(dialogue,[-1,4,2,1]);
 assert.deepEqual(warnings,[4,2,1]);
 assert.deepEqual(roster.map(e=>e.lifetime),[9,9,10,9,10]);
 assert.deepEqual(roster.map(e=>e.slow),[4,4,5,4,5]);
 assert.equal(g.KDGameData.DollCount,1);
 const route=roster[3].path;
 assert.equal(route.length,17);
 assert.equal(route.at(-1).x,15);
 assert.equal(route.at(-1).y,15);
 assert.ok(route.every(({x,y})=>!at(x,y)));
 const counts=g.RKTurnView.stats();
 assert.deepEqual([counts.actorsUpdated,counts.actorsSkipped,counts.partyOutside],[3,2,1]);
 g.RKTurnView.setEnabled(false);
 g.KinkyDungeonUpdateEnemies(1,true);
 g.KinkyDungeonUpdateEnemies(1,false);
 assert.deepEqual(roster.map(e=>e.lifetime),[8,8,9,8,9]);
});
