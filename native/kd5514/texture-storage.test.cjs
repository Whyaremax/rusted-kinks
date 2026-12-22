// SPDX-License-Identifier: MPL-2.0
// Optional native test. Pass a test HWND owned by the developer's process
// and a matching native module via RK_TEST_HWND and RK_TEXTURE_DLL.
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path');
const {RK_TEXTURE_DLL,RK_TEST_HWND}=process.env;
const disabled=!(RK_TEXTURE_DLL&&RK_TEST_HWND)&&'requires RK_TEXTURE_DLL and an isolated RK_TEST_HWND';
const words=(...v)=>Buffer.from(new Float32Array(v).buffer);
const white=[1,1,1,1];
const sprite=(id,sampler=0)=>words(12,id,8+sampler*4,0,0,64,64,...white);
const screen=()=>words(3,0,64,64,0,0,1);
const upload=(id,data,opcode=1)=>[words(opcode,id,128,128),data];
const target=(id,clear=0)=>words(3,id,128,128,128,128,clear);
const quad=(id,light=0,fog=0)=>words(4,id,0,1,light,fog,0,0,64,0,0,64,64,64,
 0,0,1,1,...white,0,0,64,64,1,light||fog?1:0,1,0,0,1,1,1);
const mask=id=>words(7,id,1/64,0,0,1,0,1/64,0,0,0,0,1,1,0,0,0,0);
function pattern(fn){
 const buf=Buffer.alloc(128*128*4);
 for(let i=0;i<buf.length;i+=4)buf.set(fn(i/4%251,i/4%239),i);
 return buf;
}
async function open(compress=false){
 const dx=require(path.resolve(RK_TEXTURE_DLL));
 const init=Buffer.alloc(compress?36:32);
 init.writeBigUInt64LE(BigInt(RK_TEST_HWND));
 init.writeUInt32LE(64,8);init.writeUInt32LE(64,12);
 init.writeUInt32LE(1,16);init.writeUInt32LE(1,28);
 if(compress)init.writeUInt32LE(1,32);
 dx(0,init);
 async function send(...buffers){
  dx(1,Buffer.concat(buffers));
  for(let n=0;dx(8);n++){
   assert(n<2000,'DX11 timeout');
   await new Promise(resolve=>setTimeout(resolve,1));
  }
 }
 async function frame(...buffers){
  dx(3);await send(...buffers,words(6));
  const pixels=dx(4);assert.equal(pixels.length,64*64*4);
  return pixels;
 }
 return {dx,frame,send};
}

test('portrait quadrants preserve thin edges, transparency, flips and layer replacement',{skip:disabled},async()=>{
 const {dx,frame,send}=await open();
 // Only DX11 uses the coverage planner. All three backends must reproduce
 // the uncropped portrait, including flips and a replaced translucent layer.
 const planner=!['dx12','vulkan'].includes(dx(5).backend);
 const layer=(id,...parts)=>[words(8,id,64,64,64,64,1,0,0,64,64),...parts,words(9)];
 const patch=(l,t,r,b,alpha=1)=>words(12,1,8,l,t,r,b,1,1,1,alpha);
 const plane=(id,marker,flip)=> {
  const [l,r]=flip?[64,0]:[0,64];
  return words(4,id,0,1,0,0,l,0,r,0,l,64,r,64,0,0,1,1,...white,
   0,0,64,64,0,0,1,marker,0,1,1,1);
 };
 const draw=(marker,flip)=>frame(screen(),plane(2,marker,flip),plane(3,marker,flip));
 async function compare(flip){
  const reference=await draw(-2,flip);
  const start=dx(5);
  for(let i=0;i<12;i++){
   const pixels=await draw(-1,flip);
   assert(pixels.equals(reference),'tile removal changed a pixel');
   if(!planner){
    assert.equal(pixels[4*(3*64+(flip?60:3))],255,'opaque patch inside portrait');
    assert.equal(pixels[4*(38*64+38)],0,'transparent gap');
    return;
   }
   if(dx(5).planHits>start.planHits)return;
  }
  assert.fail('coverage never reached a cached plan');
 }
 try{
  await send(words(1,1,1,1),Buffer.from([255,255,255,255]),
   ...layer(2,patch(3,3,5,5),patch(20,3,21,5,.5),patch(39,39,41,41),patch(60,60,64,64)),
   ...layer(3,patch(0,0,12,12),patch(16,0,32,16,.5)));
  await compare(false);
  const stats=dx(5);
  if(planner)assert(stats.coveredTexels>0&&stats.trimmedTexels>0);
  await compare(true);
  await send(...layer(3,patch(0,0,12,12,.25)));
  await compare(true);
  if(planner)assert.equal(dx(5).coverageErrors,0);
 }finally{dx(6)}
});

test('exact upload packing, swizzles, auxiliary sampling, promotion and release',{skip:disabled},async()=>{
 const {dx,frame,send}=await open();
 try{
  const baseline=dx(5);
  await send(words(1,3,1,1),Buffer.from([250,170,150,255]));
  const original=dx(5);
  for(const [name,bytes,fn] of [
   ['R8 grayscale',16384,x=>[x,x,x,255]],
   ['R8 alpha',16384,x=>[0,0,0,x]],
   ['RG8 grayscale and alpha',32768,(x,y)=>[x,x,x,y]],
   ['uniform RGBA',4,()=>[177,99,63,128]]
  ]){
   const source=pattern(fn),control=Buffer.from(source);
   // One colored texel forces RGBA8. Compare away from its filter footprint.
   control.set([3,5,9,255]);
   await send(...upload(1,source),...upload(2,control));
   const stats=dx(5);
   assert.equal(stats.bc7,0);assert.equal(stats.bc7Textures,0);
   assert.equal(stats.storageSaved,65536-bytes,name);
   assert.equal(stats.textureBytes-original.textureBytes,65536+bytes);
   assert.equal(stats.compactTextures,1);
   for(const draw of [id=>[sprite(id)],id=>[quad(id)],id=>[mask(id),quad(3)],id=>[quad(3,id)],id=>[quad(3,3,id)]]){
    const a=await frame(screen(),...draw(1));
    const b=await frame(screen(),...draw(2));
    assert(a.subarray(512).equals(b.subarray(512)),name+' '+draw);
   }
   const before=await frame(screen(),sprite(1));
   const after=await frame(target(1),screen(),sprite(1));
   assert(before.equals(after),name+' promotion changed pixels');
   assert.equal(dx(5).compactTextures,0);
   await send(words(2,1,2,2));
   assert.equal(dx(5).textureBytes,original.textureBytes);
  }
  await send(words(2,3));
  assert.equal(dx(5).textureBytes,baseline.textureBytes);
 }finally{dx(6)}
});

test('GPU timing is opt-in, counts completed frames only, and resets between sessions',{skip:disabled},async t=>{
 const {dx,frame,send}=await open();
 try{
  if(['dx12','vulkan'].includes(dx(5).backend))return t.skip('DX11 timestamp interface only');
  const set=v=>dx(10,Buffer.from([v,0,0,0]));
  assert.equal(typeof dx(10),'string','adapter name is still available');
  assert.throws(()=>dx(10,Buffer.alloc(3)));
  assert.throws(()=>set(2));
  await send(words(1,3,1,1),Buffer.from([10,90,140,255]));
  const control=await frame(screen(),sprite(3));
  assert.equal(dx(5).gpuTiming,0);assert.equal(dx(5).gpuSamples,0);
  assert.equal(set(1).gpuTiming,1);
  await send(words(1,4,1,1),Buffer.from([40,50,60,255]));
  assert.equal(dx(5).gpuSamples,0);
  for(let i=0;i<12;i++)await send(screen(),sprite(3),sprite(4),words(6));
  // A snapshot here also proves that instrumentation leaves the output alone.
  assert(control.equals(await frame(screen(),sprite(3))));
  let stats;
  for(let i=0;i<100;i++){
   stats=dx(5);
   if(stats.gpuTiming===-1)return t.skip('timestamp queries unavailable');
   if(stats.gpuSamples+stats.gpuDropped===13)break;
   await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.equal(stats.gpuSamples+stats.gpuDropped,13);
  assert(stats.gpuSamples>0);
  assert.equal(stats.gpuDraws,stats.gpuSamples,'two sprites batch into one draw');
  assert(Number.isFinite(stats.gpuMs)&&stats.gpuMs>0);
  assert.equal(set(1).gpuSamples,stats.gpuSamples,'repeated enable keeps totals');
  assert.equal(set(0).gpuTiming,0);
  await send(screen(),sprite(4),words(6));
  assert.equal(dx(5).gpuSamples,0);assert.equal(dx(5).gpuMs,0);
  assert.equal(set(1).gpuDraws,0);
  await send(screen(),sprite(3),words(6));
  set(0);set(1);
  await send(words(2,4));
  assert.equal(dx(5).gpuSamples,0,'no late samples from a previous session');
 }finally{dx(6)}
});

test('opt-in BC7 decodes on hardware and preserves pixels on target promotion',{skip:disabled},async t=>{
 const {dx,frame,send}=await open(true);
 try{
  const base=dx(5);
  if(!base.bc7Supported)return t.skip('device has no BC7 sampling');
  assert.equal(base.bc7,1);
  const color=Buffer.alloc(128*128*4);
  const colors=[[11,35,63,255],[251,93,111,255],[255,171,61,255],[0,0,0,0]];
  for(let y=0;y<128;y++)for(let x=0;x<128;x++)
   color.set(colors[((x>>2)+(y>>2))%4],4*(x+y*128));
  await send(...upload(1,color));
  const stats=dx(5);
  assert.equal(stats.bc7Textures,1);assert.equal(stats.bc7BytesSaved,49152);
  assert.equal(stats.compactTextures,0);assert.equal(stats.textureBytes-base.textureBytes,16384);
  const before=await frame(screen(),sprite(1));
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
   const offset=(x+y*64)*4,expected=colors[((x>>1)+(y>>1))%4];
   for(let c=0;c<3;c++)assert.equal(before[offset+c],expected[c]);
  }
  const after=await frame(target(1),screen(),sprite(1));
  assert(before.equals(after),'BC7 promotion altered sampled colors');
  assert.equal(dx(5).bc7Textures,0);assert.equal(dx(5).bc7BytesSaved,0);
  // Exercise both orders of the BC7 anchor and anti-correlated endpoints.
  const endpoints=[[255,1,1,255],[1,1,255,255]];
  for(let y=0;y<128;y++)for(let x=0;x<128;x++)
   color.set(endpoints[((x>>1)+(y>>2))%2],4*(x+y*128));
  const striped=await frame(...upload(1,color),screen(),sprite(1));
  assert.equal(dx(5).bc7Textures,1);
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
   const offset=(x+y*64)*4,expected=endpoints[(x+(y>>1))%2];
   for(let c=0;c<3;c++)assert.equal(striped[offset+c],expected[c]);
  }
  await send(...upload(1,pattern((x,y)=>[x,x,x,y])));
  assert.equal(dx(5).compactTextures,1);assert.equal(dx(5).bc7Textures,0);
  // Mutable sources opt out of BC7 even on a compression-enabled device.
  const mutable=pattern((x,y)=>[x,42,y,255]);
  const exact=await frame(...upload(1,mutable,13),screen(),sprite(1));
  assert.equal(dx(5).bc7Textures,0);assert.equal(dx(5).compactTextures,0);
  assert.equal(dx(5).textureBytes-base.textureBytes,65536);
  for(let i=0;i<exact.length;i+=4)assert.equal(exact[i+1],42);
  await send(...upload(1,pattern((x,y)=>[x,x,x,y]),13));
  assert.equal(dx(5).compactTextures,1);assert.equal(dx(5).bc7Textures,0);
  assert.equal(dx(5).textureBytes-base.textureBytes,32768);
  await send(words(2,1));
  assert.equal(dx(5).textureBytes,base.textureBytes);
 }finally{dx(6)}
});
