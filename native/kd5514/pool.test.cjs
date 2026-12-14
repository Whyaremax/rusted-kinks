// SPDX-License-Identifier: MIT
// KD_GAME_JS can point to any 5.5.14 resources/app/out/main.js.
// Exercise the real pool functions with a simulated clock and GPU targets.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const overlay=path.join(__dirname,'overlay/app/rusted-kinks');
const patch=fs.readFileSync(path.join(overlay,'texture-pool.js'),'utf8');
const root=path.resolve(__dirname,'../../../..');
const game=process.env.KD_GAME_JS || ['artifacts/rk0172-stock/','']
 .map(dir=>path.join(root,dir,'resources/app/out/main.js')).find(p=>fs.existsSync(p));
const sdk=game?fs.readFileSync(game,'utf8'):'';
const fixture=game?{}:{skip:'Set KD_GAME_JS to test the stock KD 5.5.14 implementation'};
const functions=['KDGetRenderTexture','KDClearContainer','KDTickRTCache','KDDoGraphicsSanitize'];
const source=functions.map(name=>sdk.match(new RegExp('^function '+name+'\\([\\s\\S]*?^}', 'm'))?.[0]).join('\n');

function pool(patched,portrait=false){
 const g=vm.createContext({now:0,disposals:0,discards:0});
 vm.runInContext(`
  let KDRTAvailable=new Map(),KDRTActive=new Map(),KDRTLookupTime=new Map();
  let KDRenderTexToDestroy=[],KDMeshToDestroy=[],KDFilterCacheToDestroy=[],KDSpritesToCull=[];
  let KDCurrentModels=new Map(),KDCULLTIMELONG=100000;
  function CommonTime(){return now}
  const PIXI={SCALE_MODES:{LINEAR:1},RenderTexture:{create:opts=>({...opts,baseTexture:{},
   destroy(full){if(!full||this.destroyed)throw Error('Bad disposal');this.destroyed=true;disposals++}
  })}};
  function release(rt,layers=[]){
   const mesh={destroy(){}};
   KDRTActive.set(mesh,rt);
   const subs=layers.map(t=>{
    const child={destroy(){}};
    KDRTActive.set(child,t);
    return [child,{rt:t,mesh:child,container:{destroy(){}}}];
   });
   KDClearContainer({RenderTexture:rt,Mesh:mesh,Container:{destroy(){}},
    SpriteGroups:new Map(),Submeshes:new Map(subs)});
  }
  function count(){return [...KDRTAvailable.values()].reduce((n,b)=>n+b.length,0)}
  function pending(){return KDRenderTexToDestroy.length}
  function discard(){discards++}
 `+source,g);
 if(portrait){
  const play=fs.readFileSync(path.join(overlay,'KDPlay5514.js'),'utf8');
  const wrap=play.match(/KDClearContainer=function KDPlayClear\([\s\S]*?^  };/m)[0];
  vm.runInContext('const clear=KDClearContainer;'+wrap,g);
 }
 if(patched){
  vm.runInContext(patch,g);
  assert.equal(typeof g.RKTexturePoolStats,'function');
 }
 return g;
}

test('an unknown game or a preexisting mod hook stays untouched',()=>{
 const g=vm.createContext(Object.fromEntries(functions.map(n=>[n,()=>{}])));
 const before=functions.map(k=>g[k]);
 vm.runInContext(patch,g);
 assert.deepEqual(functions.map(k=>g[k]),before);
 assert.equal(g.RKTexturePoolStats,undefined);
});

test('100 first returns, matched stock and patched idle lifetime',fixture,()=>{
 for(const patched of [false,true]){
  const g=pool(patched);
  for(let i=0;i<100;i++)g.release(g.KDGetRenderTexture(100+i,100,1));
  for(g.now=10000;g.now<=600000;g.now+=10000){
   g.KDTickRTCache();
   if(g.now===100000)assert.equal(g.count(),100);
   if(g.now===110000)assert.equal(g.pending(),patched?100:0);
   g.KDDoGraphicsSanitize();
  }
  console.log({patched,remaining:g.count(),destroyed:g.disposals});
  assert.equal(g.count(),patched?0:100);
  assert.equal(g.disposals,patched?100:0);
  if(patched)assert.equal(g.RKTexturePoolStats().deadlines,0);
 }
});

test('FIFO, active targets, portrait cleanup and fresh deadlines upon second return',fixture,()=>{
 for(const portrait of [false,true]){
  const g=pool(true,portrait),get=()=>g.KDGetRenderTexture(512,512,1);
  const a=get(),b=get(),c=get();
  g.release(a,[b,c]);
  assert.equal(g.discards,portrait?2:0);
  assert.equal(g.RKTexturePoolStats().deadlines,3);
  assert.equal(get(),a);
  assert.equal(get(),b);
  assert.equal(g.RKTexturePoolStats().deadlines,1);
  g.now=150000;
  g.release(b);
  g.KDTickRTCache();
  assert.equal(g.pending(),1);
  assert.equal(g.disposals,0);
  g.KDDoGraphicsSanitize();
  assert.equal(c.destroyed,true);
  assert.ok(!a.destroyed&&!b.destroyed);
  g.now=250001;
  g.KDTickRTCache();
  g.KDDoGraphicsSanitize();
  assert.equal(g.disposals,2);
  assert.equal(g.RKTexturePoolStats().deadlines,0);
  assert.ok(!a.destroyed);
 }
});

test('stale destroyed targets cannot be reissued, stale active entries cannot be freed',fixture,()=>{
 const g=pool(true),get=()=>g.KDGetRenderTexture(64,128,2);
 const a=get(),b=get();
 g.release(a,[b]);
 a.destroy(true);
 assert.equal(get(),b);
 g.release(b);
 vm.runInContext('KDRTActive.set({},KDRTAvailable.values().next().value[0])',g);
 g.now=200000;
 g.KDTickRTCache();
 g.KDDoGraphicsSanitize();
 assert.ok(!b.destroyed);
 assert.equal(g.count(),0);
 assert.equal(g.RKTexturePoolStats().deadlines,0);
});
