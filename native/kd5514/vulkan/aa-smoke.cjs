// SPDX-License-Identifier: MPL-2.0
'use strict';
const assert=require('node:assert/strict');
async function test(dx,parent=Buffer.alloc(8)){
 const init=Buffer.alloc(32);
 parent.copy(init,0,0,8);
 const start=(samples,grid,w=64)=>{
  init.writeUInt32LE(w,8);init.writeUInt32LE(w===64?64:w/2,12);
  init.writeUInt32LE(samples,16);init.writeUInt32LE(grid,28);
  return dx(0,init);
 };
 const words=(...v)=>Buffer.from(new Float32Array(v).buffer);
 const submit=async(...chunks)=>{
  dx(1,Buffer.concat(chunks));
  for(let i=0;dx(8);i++){
   assert(i<5000,'GPU timeout');
   await new Promise(r=>setTimeout(r,1));
  }
 };
 const draw=async(clear,quad)=>{
  dx(3);
  await submit(words(3,0,64,64,0,0,clear,...(clear===2?[8,4,12,9]:[])),
   words(12,1,8,...quad,1,1,1,1,6));
  const buf=dx(4);assert.equal(buf.length,64*64*4);
  return buf;
 };
 try{
  const caps=start(1,1);dx(6);
  const tested=[];
  for(const n of [2,4,8,16,32,64])if(caps.msaaMask&n){
   assert.equal(start(n,1).samples,n);
   await submit(words(1,1,1,1),Buffer.from([255,0,0,255]));
   const a=await draw(1,[0,0,32.5,64]);
   assert(a[32*4]>0&&a[32*4]<255,'multisample edge');
   const b=await draw(2,[9,4,11,9]);
   assert.equal(b[4*(4*64+8)],0);assert.equal(b[4*(4*64+7)],255);
   tested.push(n+'x MSAA');dx(6);
  }
  for(const g of caps.maxGrid===1?[]:[2,3,4,8]){
   const stats=start(1,g);
   assert.equal(stats.grid,g);assert.equal(stats.effectiveSamples,g*g);
   await submit(words(1,1,1,1),Buffer.from([255,0,0,255]));
   const a=await draw(1,[0,0,32+1/g,64]);
   assert(Math.abs(a[32*4]-255/g)<=1,'subpixel grid '+g+' value '+a[32*4]);
   const b=await draw(2,[8,4,9+1/g,9]);
   assert.equal(b[4*(4*64+9)],a[32*4]);
   assert.equal(b[4*(4*64+10)],0);assert.equal(b[4*(4*64+12)],255);
   assert.equal(b[4*(3*64+10)],255);
   const before=dx(5);
   await submit(words(3,0,64,64,0,0,0,6));
   const idle=dx(5);
   assert.equal(idle.unchanged,before.unchanged+1);assert.equal(idle.draws,before.draws);
   tested.push(g*g+'x SSAA');dx(6);
  }
  if(caps.maxGrid!==1&&process.env.RK_AA_MAX==='1'){
   for(const w of [4000,2000]){
    const grid=Math.min(32,Math.floor(caps.maxSide/w),Math.floor(Math.sqrt(caps.aaBytes/(2*w*w))));
    if(grid<2)continue;
    const active=start(1,grid,w);
    assert.equal(active.grid,grid);
    await submit(words(1,1,1,1),Buffer.from([255,0,0,255]));
    dx(3);
    await submit(words(3,0,w,w/2,0,0,1,12,1,8,0,0,32+1/grid,w/2,1,1,1,1,6));
    const a=dx(4);
    assert.equal(a.length,w*w*2);
    assert(Math.abs(a[32*4]-255/grid)<=1,'full-size SSAA edge '+a[32*4]);
    tested.push(w+'px at '+grid**2+'x SSAA');dx(6);
   }
  }
  return {adapter:caps.adapter,maxSide:caps.maxSide,aaBytes:caps.aaBytes,tested};
 }finally{dx(6)}
}
module.exports=test;
if(require.main===module)test(require(require('node:path').resolve(process.argv[2]))).then(console.log);
