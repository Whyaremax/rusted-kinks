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
