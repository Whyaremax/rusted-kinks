// SPDX-License-Identifier: MIT
// Run after package.py. Exercise the 5.5.14 adapter on synthetic maps.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/kd5514-turns.js'),'utf8');
function fixture(wasm){
 const src=source.replace('__RK_PATH_WASM__',wasm)
   .replace('const existing=globalThis[name];','const existing=globalThis[name]; if(name==="KinkyDungeonFindPath"){globalThis[name]=fn;return;}');
 const env={
  KDMapData:{GridWidth:70,GridHeight:70},KDPathfindingCacheFails:0,
  KinkyDungeonMovableTilesEnemy:'enemy',KinkyDungeonMovableTilesSmartEnemy:'smart',KinkyDungeonGroundTiles:'ground',
  KDistChebyshev:(x,y)=>Math.max(Math.abs(x),Math.abs(y)), KDistEuclideanApprox:Math.hypot,
  KinkyDungeonTilesGet:()=>null,KinkyDungeonEnemyAt:()=>null,KDEffectTileTagsLoc:()=>({}),
  KinkyDungeonPlayerEntity:{x:-1,y:-1},KDTileSlows:()=>false,
  KinkyDungeonMapGet:(x,y)=>x<0||y<0||x>=70||y>=70?'#':env.tiles[x+70*y],
  KinkyDungeonGetPath:closed=>Array.from(closed.values())
 };
 new Function('globalThis','env','with(env){'+src+'\n}')(env,env);
 return env;
}
test('same expansion order as JS on weighted maps, ties, small and unreachable searches',t=>{
 const file=path.join(__dirname,'dist/path.wasm');
 if(!fs.existsSync(file))return t.skip('run package.py first');
 const a=fixture('!'),b=fixture(fs.readFileSync(file).toString('base64'));
 assert.equal(a.KD5514Turns.wasm,false);
 assert.equal(b.KD5514Turns.wasm,true);
 let seed=42;
 for(let i=0;i<12;i++){
  a.tiles=b.tiles=Array.from({length:4900},()=>i===0?'0':'00000#NV'[(seed=Math.imul(seed,1664525)+1013904223>>>0)>>>29]);
  if(i===11)for(let x=0;x<70;x++)a.tiles[x+35*70]='#';
  const run=e=>e.KinkyDungeonFindPath(2,2,i===1?5:65,i===1?6:65,false,true,true,'0NV');
  const expected=run(a);
  assert.deepEqual(run(b),expected);
  if(!i)assert.ok(expected.length>500);
 }
 assert.ok(b.KD5514Turns.wasmStats.pops>1000);
 console.log(b.KD5514Turns.wasmStats);
});

// Compare against the actual 5.5.14 search. Never include the game bundle
// in this project or let a reimplementation stand in for the reference.
const vm=require('node:vm');
const bundle=process.env.KD_GAME_JS||path.resolve(__dirname,'../../../../resources/app/out/main.js');
const needsGame=fs.existsSync(bundle)?{}:{skip:'Set KD_GAME_JS to the KD 5.5.14 bundle'};
function gameSearch(){
 const raw=fs.readFileSync(bundle,'utf8').replaceAll('\r','');
 const names=['KinkyDungeonFindPath','KinkyDungeonGetPath','KinkyDungeonMapGet','KinkyDungeonTilesGet',
  'KDWiredDoorPathable','KinkyDungeonVisionGet','KinkyDungeonFogGet','KinkyDungeonNoEnemyExceptSub',
  'KDTileSlows','KDEffectTileTags','KDEffectTileTagsLoc','KDGetEffectTiles','KDGetEffectTilesLoc',
  'KinkyDungeonEffectTilesGet','KDistEuclideanApprox','KDistChebyshev','KinkyDungeonEnemyAt',
  'KDGetEnemyCache','KDPlayer'];
 const parts=names.map(n=>{
  const i=raw.indexOf('\nfunction '+n+'(')+1;
  assert.ok(i,n);
  return raw.slice(i,raw.indexOf('\n}',i)+2);
 });
 const g=vm.createContext({atob,
  KDUpdateEnemyCache:true,KDEnemyCache:null,KDEnemyEventCache:null,KDIDCache:null,
  KDPathfindingCacheFails:0,KDMapExtraData:{},KDPFTrim:40,
  KinkyDungeonPlayerEntity:{x:3,y:6,player:true},KinkyDungeonMovableTilesSmartEnemy:'D0dVNgWL',
  KinkyDungeonMovableTilesEnemy:'0dVNgWL',KinkyDungeonGroundTiles:'0',
  KDIsFlying:e=>!!e.fly,KDChillWalk:()=>false,KDSlimeWalker:()=>true,
  KDLocks:{blue:{canNPCPass:(x,y,tile,enemy)=>enemy.key}},
  KinkyDungeonCanSwapWith:e=>!!e.swap,KDCanPassEnemy:(p,e)=>!!e?.pass,
 });
 vm.runInContext(parts.join('\n'),g);
 const stock=g.KinkyDungeonFindPath;
 const wasm=path.join(__dirname,'dist/path.wasm');
 const optimized=source.replace('__RK_PATH_WASM__',fs.existsSync(wasm)?fs.readFileSync(wasm).toString('base64'):'!')
  .replace('globalThis.KD5514Turns={','globalThis.usage=()=>generation;globalThis.KD5514Turns={');
 vm.runInContext(optimized,g);
 assert.notEqual(stock,g.KinkyDungeonFindPath);
 const fast=g.KinkyDungeonFindPath;
 function check(args){
  const run=fn=>{
   g.KinkyDungeonFindPath=fn;
   g.KDUpdateEnemyCache=true;
   g.KDPathfindingCacheFails=0;
   const result=fn(...args);
   return [JSON.stringify(result),g.KDPathfindingCacheFails];
  };
  const expected=run(stock);
  assert.deepEqual(run(fast),expected);
 }
 return {g,check};
}
test('actual KD path parity across fog, locks, weights, blockers, wires and changing maps',needsGame,()=>{
 const {g,check}=gameSearch();
 let seed=3177;
 const roll=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n;
 for(let m=0;m<10;m++){
  const w=14+roll(12),h=12+roll(9);
  const cells=Array.from({length:w*h},()=>('0000000#dDgWLVN')[roll(15)]);
  const map=g.KDMapData={GridWidth:w,GridHeight:h,Entities:[],EffectTiles:{},Tiles:{},TilesMemory:{},
   FogGrid:Array.from(cells,()=>roll(3)),Traffic:Array.from({length:h},()=>Array.from({length:w},()=>roll(3)-1))};
  g.KDMapExtraData.VisionGrid=Array.from(cells,()=>roll(3));
  for(let i=0;i<cells.length;i++){
   const x=i%w,y=Math.floor(i/w),p=x+','+y;
   if(!x||!y||x===w-1||y===h-1)cells[i]='#';
   if(cells[i]==='d'&&roll(2))map.TilesMemory[p]='Open';
   if(cells[i]==='D')map.Tiles[p]={Lock:'blue'};
   if(i%29===0)map.EffectTiles[p]={ice:{tags:['ice','danger']}};
   if(i%17===0)map.Entities.push({x,y,id:i,Enemy:{immobile:i%3===0},swap:i%5===0,pass:i%7===0});
  }
  map.Tiles['5,5']={wireType:'AutoDoor_Open'};cells[5+5*w]='#';
  map.EffectTiles['4,5']={plate:{tags:['wire','pathplate']}};
  map.Grid=Array.from({length:h},(_,y)=>cells.slice(y*w,y*w+w).join('')).join('\n');
  const tiles=g.KinkyDungeonMovableTilesSmartEnemy;
  const enemy={Enemy:{},key:m%2===0,fly:m===1};
  const args=[3,6,w-3,h-3,true,false,false,tiles,false,false,true,g.KinkyDungeonPlayerEntity,
   false,undefined,false,true,true,undefined,undefined,false,6,false,true,true];
  check(args);
  map.FogGrid.fill(0);g.KDMapExtraData.VisionGrid.fill(0);
  check(args);
  for(const trimmed of [false,true]){
   check([3,6,w-2,h-2,true,true,false,tiles,false,false,false,enemy,trimmed]);
   check([3,6,w-2,h-2,true,false,true,tiles,false,true,false,enemy,trimmed,undefined,true]);
  }
 }
 assert.ok(g.usage()>0,'exercise the accelerated search on stock helpers');
 const n=g.usage(),old=g.KinkyDungeonTilesGet;
 g.KinkyDungeonTilesGet=loc=>old(loc)||{OL:true};
 check([2,2,6,6,true,true,false,'0dD']);
 assert.equal(g.usage(),n,'late mod replacements must bypass memoization');
});
