// SPDX-License-Identifier: MPL-2.0
// Targeted edits for KD 5.5.14. Adapted from Kinky Dungeon by Ada18980.
(()=>{
 'use strict';

 // The main process supplies these edits to the hash-checked bundle patcher.
 // The same file is a classic script after main.js in the renderer, independent
 // of the optional pathfinding accelerator. Never replace the entity array:
 // collisions, removals by index, events and paths still need the entire map.
 if(typeof window==='undefined'&&typeof module!=='undefined'&&module.exports){
  const setup=(s,delta='delta')=>s.replace('{','{ const rkView=globalThis.RKTurnView?.turn('+delta+');');
  const guard=' if(rkView&&!rkView.actor(enemy))continue;';
  const fieldGuard=' if(rkView&&!rkView.field(b))continue;';
  const eachEnemy='for (let enemy of KDMapData.Entities) {';
  function bounded(line){
   // Preserve KD's map edge exclusions and its original traversal order.
   for(const [v,size,low,high] of [['X','Width','left','right'],['Y','Height','top','bottom']]){
    for(const edge of [0,1]){
     const end='KDMapData.Grid'+size+(edge?' - 1':'');
     line=line.replace('let '+v+' = '+edge+'; '+v+' < '+end+';',
      'let '+v+' = rkView?Math.max('+edge+',rkView.'+low+'):'+edge+
      '; '+v+' < (rkView?Math.min('+end+',rkView.'+high+'+1):'+end+');');
    }
   }
   return line;
  }
  function vision(s){
   // Reuse the actual calcVision result, including sleep, blindness and mods.
   // Only shorten loops already gated by KD's rad2. Keep lighting, fog memory,
   // revealed tiles and the full vision grid for hooks and distant light sources.
   const lines=s.replace('let rad2 = rad + 8;',
    '$& const rkView=globalThis.RKTurnView?.sight(KDMapData,rad,rad2);').split('\n');
   lines.forEach((line,i)=>{
    if(line.includes('KDistChebyshev(X - KDPlayer().x, Y - KDPlayer().y)')&&line.includes('rad2')){
     lines[i-2]=bounded(lines[i-2]);
     lines[i-1]=bounded(lines[i-1]);
    }
   });
   return lines.join('\n');
  }
  function enemies(s){
   return setup(s,'maindelta')
    .replace('if (KDIsTimeImmune(entity))','if(rkView&&!rkView.actor(entity))continue; $&')
    .replace('KinkyDungeonUpdateDialogue(enemy,','if(!rkView||rkView.actor(enemy)) $&')
    // Keep the global doll and summon limits, including dormant enemies.
    .replace('let tile = KinkyDungeonTilesGet(enemy.x + "," + enemy.y);',
     'if(rkView&&!rkView.actor(enemy)){if(enemy.Enemy.tags.doll)KDGameData.DollCount++;continue;} $&')
    .replace('if (enemy.vulnerable > 0)','if(rkView&&!rkView.actor(enemy,true))continue; $&')
    .replace('KDCheckVulnerableBackstab(enemy);',guard+' $&');
  }
  function localTiles(s){
   const lines=setup(s).split('\n').map(bounded);
   // A party member outside the view also needs the terrain under their feet.
   // Reuse exactly the same dispatch as the grid scan, once per distinct cell.
   const start=s.indexOf('let tt = KinkyDungeonMapGet(X, Y);');
   const body=s.slice(start,s.indexOf('\n        }',start)).replace(/\s*\n\s*/g,' ');
   lines[lines.length-2]+=' if(rkView)for(const [X,Y] of rkView.partyCells().values()){'+body+'}';
   return lines.join('\n');
  }
  module.exports={changes:[
   ['KinkyDungeonMakeVisionMap','03ffdf2332ff4c98',vision],
   ['KinkyDungeonUpdateEnemies','7760256951e7b681',enemies],
   ['KinkyDungeonUpdateBuffs','4fcd07ecd327f79f',s=>setup(s,'endFloor?0:delta')
    .replace(eachEnemy,eachEnemy+guard).replace('for (let enemy of nearby) {','$&'+guard)
    .replace('for (let b of KDMapData.Bullets) {','$&'+fieldGuard)],
   ['KinkyDungeonUpdateBullets','bb0d01a9693e4ae2',s=>setup(s)
    .replace('let b = KDMapData.Bullets[bi];','$&'+fieldGuard)
    .replace('let b = KDMapData.Bullets[E];','$&'+fieldGuard)],
   ['KinkyDungeonUpdateBulletsCollisions','ae8aed546f918cae',s=>setup(s)
    .replace('let b = KDMapData.Bullets[E];','$&'+fieldGuard)],
   ['KDCommanderUpdateRoles','f0a9fb9312190d7b',s=>setup(s,'data.delta').replace(eachEnemy,eachEnemy+guard)],
   ['KDCommanderUpdateOrders','189f9856a505beb3',s=>setup(s,'data.delta').replace('if (enemy) {','$&'+guard)],
   ['KDUpdateEffectTiles','f62f3e725f7cc191',s=>setup(s).replace(eachEnemy,eachEnemy+guard)
    .replace('let location = loc[1];','if(rkView&&!rkView.effect(loc[0]))continue; $&')],
   ['KinkyDungeonUpdateTileEffects','e6310359f82491dc',localTiles],
   ['KDDrawEffectTiles','de332e6751d480d1',s=>s.replace('Object.values(KDMapData.EffectTiles)',
    'globalThis.RKTurnView?.draw(KDMapData.EffectTiles,CamX,CamY)??$&')],
  ]};
  return;
 }

 if(globalThis.RKTurnView)return;
 let enabled=globalThis.rustedGraphics?.running?.aggressiveTurns===true;
 const radii=new WeakMap();
 const counts={actorsUpdated:0,actorsSkipped:0,partyOutside:0,effectsUpdated:0,effectsSkipped:0};
 const valid=n=>Number.isFinite(n)&&n>0;
 function ready(){
  return enabled&&typeof KinkyDungeonState!=='undefined'&&KinkyDungeonState==='Game'&&
   typeof KDMapData!=='undefined'&&valid(KDMapData?.GridWidth)&&valid(KDMapData.GridHeight)&&
   typeof KinkyDungeonPlayerEntity!=='undefined'&&Number.isFinite(KinkyDungeonPlayerEntity?.x)&&
   Number.isFinite(KinkyDungeonPlayerEntity.y);
 }
 function box(left,top,right,bottom){
  return {left:Math.max(0,Math.ceil(left)),top:Math.max(0,Math.ceil(top)),
   right:Math.min(KDMapData.GridWidth-1,Math.floor(right)),
   bottom:Math.min(KDMapData.GridHeight-1,Math.floor(bottom))};
 }
 function bounds(){
  if(!ready()||typeof KDGameData==='undefined'||!KDGameData)return null;
  const {x,y}=KinkyDungeonPlayerEntity;
  if(x<0||y<0||x>=KDMapData.GridWidth||y>=KDMapData.GridHeight)return null;
  const width=typeof KinkyDungeonGridWidthDisplay==='number'?KinkyDungeonGridWidthDisplay:0;
  const height=typeof KinkyDungeonGridHeightDisplay==='number'?KinkyDungeonGridHeightDisplay:0;
  const radius=radii.get(KDMapData)??KDGameData.MaxVisionDist;
  const seeAll=typeof KinkyDungeonSeeAll!=='undefined'&&KinkyDungeonSeeAll;
  // Before the first vision pass, use KD's maximum or the physical viewport.
  // If neither is available leave the whole turn alone.
  const r=!seeAll&&valid(radius)?radius:Infinity;
  if(!valid(width)||!valid(height))return r===Infinity?null:box(x-r-1,y-r-1,x+r+1,y+r+1);
  // Match DrawGame's asymmetric camera. Inspect mode pans the drawing only.
  const ox=typeof KDPlayerOffsetX==='function'?KDPlayerOffsetX():0;
  const cx=x-ox-Math.floor(width/2),cy=y-Math.floor(height/2);
  if(!Number.isFinite(cx)||x<cx||x>=cx+width)return null;
  return box(Math.max(cx,x-r)-1,Math.max(cy,y-r)-1,
   Math.min(Math.ceil(cx+width)-1,x+r)+1,Math.min(Math.ceil(cy+height)-1,y+r)+1);
 }
 function inside(b,x,y){
  return x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom;
 }
 function location(b,key){
  const i=key.indexOf(',');
  const x=Number(key.slice(0,i)),y=Number(key.slice(i+1));
  // Unknown mod keys do not establish an off-screen position.
  return i<1||!Number.isFinite(x)||!Number.isFinite(y)||inside(b,x,y);
 }
 class View{
  constructor(b){
   Object.assign(this,b);
   this.party=KDGameData.Party;
  }
  actor(e,count=false){
   const local=inside(this,e.x,e.y)||!Number.isFinite(e.x)||!Number.isFinite(e.y);
   const active=local||!!this.party?.some(member=>member.id==e.id);
   if(count){
    if(active)counts.actorsUpdated++;
    else counts.actorsSkipped++;
    if(!local&&active)counts.partyOutside++;
   }
   return active;
  }
  partyCells(){
   if(this.cells)return this.cells;
   this.cells=new Map();
   for(const member of this.party||[]){
    const e=KinkyDungeonFindID(member.id);
    if(e&&!inside(this,e.x,e.y)&&e.x>0&&e.x<KDMapData.GridWidth-1&&e.y>0&&e.y<KDMapData.GridHeight-1)
     this.cells.set(e.x+','+e.y,[e.x,e.y]);
   }
   return this.cells;
  }
  effect(key){
   const active=location(this,key)||this.partyCells().has(key);
   if(active)counts.effectsUpdated++;
   else counts.effectsSkipped++;
   return active;
  }
  field(b){
   // KD also stores stationary hazards and auras as bullets. In-flight
   // shots must finish their trajectory instead of piling up at the rim.
   const {x,y,bullet}=b;
   if(!bullet||b.vx||b.vy||!Number.isFinite(x)||!Number.isFinite(y)||inside(this,x,y)||
    bullet.followPlayer||bullet.followCaster||bullet.cancelCaster)return true;
   const spell=bullet.spell;
   if(spell?.buffs&&!Array.isArray(spell.buffs))return true;
   let radius=Math.max(0,bullet.aoe||0,spell?.aoe||0);
   for(const buff of spell?.buffs||[])radius=Math.max(radius,buff.range||0);
   if(!Number.isFinite(radius)||x>=this.left-radius&&x<=this.right+radius&&
    y>=this.top-radius&&y<=this.bottom+radius)return true;
   for(const [px,py] of this.partyCells().values())
    if(Math.abs(px-x)<=radius&&Math.abs(py-y)<=radius)return true;
   return false;
  }
 }
 globalThis.RKTurnView={
  setEnabled(value){return enabled=value===true;},
  stats(){return {enabled,bounds:bounds(),...counts};},
  turn(delta){
   if(!enabled||!(delta>0))return null;
   const b=bounds();
   return b?new View(b):null;
  },
  sight(map,radius,reach){
   if(!map||!valid(radius))return null;
   radii.set(map,radius);
   if(!ready()||!valid(reach))return null;
   const {x,y}=KinkyDungeonPlayerEntity;
   return box(x-reach,y-reach,x+reach,y+reach);
  },
  draw(tiles,cx,cy){
   if(!ready()||!Number.isFinite(cx)||!Number.isFinite(cy)||
    !valid(KinkyDungeonGridWidthDisplay)||!valid(KinkyDungeonGridHeightDisplay))return null;
   const b=box(cx-1,cy-1,Math.ceil(cx+KinkyDungeonGridWidthDisplay),Math.ceil(cy+KinkyDungeonGridHeightDisplay));
   const visible=[];
   for(const key of Object.keys(tiles))if(location(b,key))visible.push(tiles[key]);
   return visible;
  },
 };
})();
