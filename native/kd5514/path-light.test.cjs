// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const fs=require('node:fs'),vm=require('node:vm');
const script=new vm.Script(fs.readFileSync(require.resolve('./overlay/app/rusted-kinks/path-light.js'),'utf8'));
const page=vm.createContext({Float32Array});
vm.runInContext('Math.random=()=>{throw Error("Lighting must not consume game RNG")}',page);
script.runInContext(page);
const {bounce}=page.RKPathLight;

function field(wall,{size=11,radius=5,x=5,y=5}={}){
 const blocked=new Uint8Array(size*size),direct=new Float32Array(size*size);
 for(let j=0;j<size;j++)for(let i=0;i<size;i++){
  const k=j*size+i;
  blocked[k]=wall(i,j);
  if(!blocked[k])direct[k]=Math.max(0,1-Math.hypot(i-x,j-y)/radius);
 }
 return {size,originX:0,originY:0,lightX:x,lightY:y,radius,blocked,direct};
}
test('a visible wall reflects into its lit side and respects the input intensity',()=>{
 const a=field(x=>x===7),direct=a.direct.slice(),blocked=a.blocked.slice();
 const out=bounce(a);
 assert.ok(out instanceof Float32Array);
 assert.equal(out.length,a.size*a.size);
 assert.deepEqual(a.direct,direct);assert.deepEqual(a.blocked,blocked);
 assert.ok(out[5*11+6]>out[5*11+5]&&out[5*11+5]>0);
 for(let y=0;y<11;y++)for(let x=7;x<11;x++)assert.equal(out[y*11+x],0);
 const half=bounce({...a,direct:a.direct.map(v=>v/2)});
 assert.deepEqual(half,out.map(v=>v/2));
 assert.ok(!bounce({...a,direct:new Float32Array(out.length)}).some(Boolean));
});
test('no reflecting surface, no light at the footprint edge or from empty space',()=>{
 const a=field(()=>false);
 assert.ok(!bounce(a).some(Boolean));
 assert.ok(!bounce({...a,lightX:0,lightY:0}).some(Boolean));
 const wall=field(x=>x===7);
 for(const radius of [NaN,Infinity,0,-1])assert.ok(!bounce({...wall,radius}).some(Boolean));
 assert.ok(!bounce({...wall,originX:30}).some(Boolean));
});
test('a wall can scatter around a corner only while the return path stays open',()=>{
 const a=field((x,y)=>y===4||x===6&&y>=6,{size:15,radius:7,x:5,y:6});
 // The source is one tile west of the vertical partition. Only the
 // horizontal surface north of it can illuminate the east-side shadow.
 for(let y=6;y<15;y++)for(let x=7;x<15;x++)a.direct[y*15+x]=0;
 const receiver=6*15+7;
 assert.ok(bounce(a)[receiver]>0);
 // Filling the gap occludes both segments, even with stale direct data.
 a.blocked[5*15+6]=1;
 assert.equal(bounce(a)[receiver],0);
 // A diagonally touching pair of walls is sealed too.
 a.blocked[5*15+6]=0;
 a.blocked[5*15+7]=1;
 assert.equal(bounce(a)[receiver],0);
});
test('rebuilds are deterministic, independent of world offset, and symmetric',()=>{
 const a=field(x=>x===7),normal=bounce(a);
 const shifted={...a,originX:-53,originY:26,lightX:-48,lightY:31};
 assert.deepEqual(bounce(shifted),normal);
 assert.deepEqual(bounce(a),normal);
 const rotated=bounce(field((x,y)=>y===7));
 for(let y=0;y<11;y++)for(let x=0;x<11;x++)
  assert.ok(Math.abs(rotated[x*11+y]-normal[y*11+x])<1e-7);
 script.runInContext(page);
 assert.equal(page.RKPathLight.bounce,bounce);
});
test('fractional light positions, wall torches and clipped fields respect radius and blockers',()=>{
 for(const pos of [{x:5,y:5},{x:4.75,y:4.5},{x:.25,y:4.5}]){
  const a=field((x,y)=>x===7||x===5&&y===5||y===2,{...pos,radius:4.5});
  const out=bounce(a);
  assert.ok(out.some(v=>v>0));
  for(let i=0;i<out.length;i++){
   assert.ok(Number.isFinite(out[i])&&out[i]>=0&&out[i]<=.24);
   if(a.blocked[i]||Math.hypot(i%11-pos.x,Math.floor(i/11)-pos.y)>=a.radius)assert.equal(out[i],0);
  }
 }
});
