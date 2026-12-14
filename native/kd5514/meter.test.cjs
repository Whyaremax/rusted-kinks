// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const script=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/meter.js'),'utf8');
function meter(){
 const calls=[],stats={frames:8,gpuTiming:1,gpuSamples:0,gpuDraws:0,gpuMs:0,textureBytes:2*1048576};
 let time=0,run,key,el,bounds=0;
 const diag={updates:0,updateMs:0,refreshBounds(){bounds++}};
 const box={
  window:{KDNative:diag},performance:{now:()=>time},
  kd11Output:{timing:async value=>{calls.push(value);return {...stats}}},
  addEventListener:(name,fn)=>{if(name==='keydown')key=fn},
  document:{createElement:()=>({style:{},remove:()=>{el=null}}),body:{appendChild:n=>{el=n}}},
  setTimeout(fn){run=fn;return 1},clearTimeout(){run=null}
 };
 vm.runInNewContext(script,box);
 return {stats,diag,box,calls,key,element:()=>el,bounds:()=>bounds,
  async tick(){time+=1000;await run();return el.textContent}};
}
test('F9 shows real presents separately from updates, idles and disables polling',async()=>{
 const m=meter(),event={key:'F9',preventDefault(){}};
 m.key({...event,repeat:true});m.key({...event,shiftKey:true});assert.equal(m.calls.length,0);
 m.key(event);await new Promise(setImmediate);
 Object.assign(m.stats,{frames:38,gpuSamples:29,gpuMs:58,gpuDraws:87});
 Object.assign(m.diag,{updates:60,updateMs:90});
 const text=await m.tick();
 assert.match(text,/30 FPS +60 updates\/s/);
 assert.match(text,/Update 1.50 ms +GPU 2.00 ms/);
 assert.match(text,/Draws 3 +Textures 2 MiB/);
 assert.match(await m.tick(),/GPU idle/);
 m.stats.gpuTiming=-1;
 assert.match(await m.tick(),/GPU unavailable/);
 m.key(event);
 assert.equal(m.element(),null);assert.equal(m.diag.measuring,false);assert.equal(m.bounds(),2);
 assert.deepEqual(m.calls,[true,undefined,undefined,undefined,false]);
});
test('closing the meter discards late stats and a failed query cannot stop the game',async()=>{
 const m=meter();let release;
 m.box.kd11Output.timing=on=>on?new Promise(resolve=>{release=resolve}):Promise.resolve();
 m.diag.meter.toggle();m.diag.meter.toggle();
 release(m.stats);await new Promise(setImmediate);
 assert.equal(m.element(),null);
 m.box.kd11Output.timing=async()=>{throw Error('test failure')};
 m.diag.meter.toggle();await new Promise(setImmediate);
 assert.match(m.element().textContent,/unavailable/);
 m.diag.meter.toggle();
 assert.equal(m.diag.meter.visible,false);
});
