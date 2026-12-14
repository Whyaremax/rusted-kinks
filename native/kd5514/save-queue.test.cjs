// SPDX-License-Identifier: MPL-2.0
// KD 5.5.14 queue fixture adapted from Kinky Dungeon by Ada18980.
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const patch=require('./overlay/app/rusted-kinks/save-queue.cjs');
const {patchBundle}=require('./overlay/app/rusted-kinks/game-source.cjs');

const fixture=`
let KDSaveQueue = [];
let KDSaveBusy = false;
function KinkyDungeonSaveGame(ToString = false) {
    let save = JSON.parse(JSON.stringify(KinkyDungeonGenerateSaveData()));
    if (!ToString && !KDGameData.TestState) {
        KDSaveQueue.push(save);
    }
    return save;
}
function tick() {
    if (KDSaveQueue.length > 8) {
        KDSaveQueue = [KDSaveQueue[KDSaveQueue.length - 1]];
    }
    if (KDSaveQueue.length > 0 && !KDSaveBusy) {
        KDSaveBusy = true;
        let ss = KDSaveSlot;
        let sd = JSON.stringify(KDSaveQueue.splice(0, 1)[0]);
        return compress(sd).then(data=>{
            if(ss!=undefined)db.push([ss,data]);
        }).finally(()=>{KDSaveBusy=false});
    }
}
`+Array.from({length:10},(_,i)=>'function auto'+i+'(){\n    KinkyDungeonSaveGame();\n}').join('\n');
function setup(){
 const state={gold:12,items:[{count:4}],nested:{nil:undefined,nan:NaN},seq:[undefined,,1]};
 const calls={parse:0,stringify:0,generate:0};
 const game=vm.createContext({
  KDSaveSlot:5,db:[],KDGameData:{},state,calls,compress:async s=>s,
  KinkyDungeonGenerateSaveData(){calls.generate++;return state},
  JSON:{
   parse(s){calls.parse++;return JSON.parse(s)},
   stringify(o){calls.stringify++;return JSON.stringify(o)}
  }
 });
 vm.runInContext(patch(fixture)+'\nfunction queue(){return KDSaveQueue}',game);
 return game;
}
test('preserve line numbers and require both ends of the 5.5.14 queue',()=>{
 for(const lineEnd of ['\n','\r\n']){
  const source=fixture.replaceAll('\n',lineEnd),out=patch(source);
  const prefix='// 🗝️ 衣装'+lineEnd;
  assert.ok(patchBundle(Buffer.from(prefix+source),false).equals(Buffer.from(prefix+out)));
  assert.equal(out.split(lineEnd).length,source.split(lineEnd).length);
  assert.equal(out.match(/RK5514SaveQueue\.enqueue\(/g)?.length,10);
  assert.equal(patch(out),out);
  for(const mismatch of ['let save = JSON.parse','let sd = JSON.stringify','    KinkyDungeonSaveGame();']){
   const other=source.replace(mismatch,'changed');
   assert.equal(patch(other),other);
   const bytes=Buffer.from(other);
   assert.equal(patchBundle(bytes,false),bytes);
  }
 }
});
test('one immutable JSON snapshot, no extra parse or stringify, original dequeue slot',async()=>{
 const g=setup();
 const expected=JSON.stringify(g.state);
 g.auto1();
 g.state.items[0].count++;
 g.KDSaveSlot=7;
 const pending=g.tick();
 g.KDSaveSlot=8;
 await pending;
 assert.equal(g.db[0][0],7);
 assert.equal(g.db[0][1],expected);
 assert.deepEqual(g.calls,{generate:1,parse:0,stringify:1});
 assert.equal(g.queue().length,0);
});
test('public API retains return identity, mutable snapshots, exports and test mode',async()=>{
 const g=setup(),save=g.KinkyDungeonSaveGame();
 assert.strictEqual(save,g.queue()[0]);
 save.items[0].count=80;
 assert.equal(g.state.items[0].count,4);
 await g.tick();
 assert.equal(JSON.parse(g.db[0][1]).items[0].count,80);
 const exported=g.KinkyDungeonSaveGame(true);
 assert.deepEqual(exported,JSON.parse(JSON.stringify(g.state)));
 assert.equal(g.queue().length,0);
 g.KDGameData.TestState='TileEditor';
 g.auto0();
 assert.equal(g.queue().length,0);
});
test('mod reads and writes materialize ordinary values, mod wrappers still run',async()=>{
 const g=setup();
 g.auto0();
 const head=g.queue()[0];
 assert.strictEqual(head,g.queue()[0]);
 head.items[0].count=99;
 await g.tick();
 assert.equal(JSON.parse(g.db[0][1]).items[0].count,99);
 g.auto2();
 g.queue()[0]={replaced:1};
 await g.tick();
 assert.equal(g.db[1][1],'{"replaced":1}');
 const orig=g.KinkyDungeonSaveGame;
 g.KinkyDungeonSaveGame=()=>{orig().gold=42};
 g.auto3();
 await g.tick();
 assert.equal(JSON.parse(g.db[2][1]).gold,42);
});
test('queued public and automatic saves preserve FIFO, busy, overflow and cancellation',async()=>{
 const g=setup();
 g.auto0();
 g.state.gold=15;
 g.KinkyDungeonSaveGame();
 const first=g.tick();
 assert.equal(g.tick(),undefined);
 await first;
 await g.tick();
 assert.deepEqual(g.db.map(([,v])=>JSON.parse(v).gold),[12,15]);
 for(let i=0;i<9;i++){g.state.gold=i;g.auto7()}
 await g.tick();
 assert.equal(g.queue().length,0);
 assert.equal(JSON.parse(g.db[2][1]).gold,8);
 g.auto5();
 vm.runInContext('KDSaveQueue=[]',g);
 assert.equal(g.tick(),undefined);
 assert.equal(g.db.length,3);
});
test('invalid snapshots fail before enqueue and never run the generator twice',()=>{
 const g=setup();
 g.state.loop=g.state;
 assert.throws(()=>g.auto0(),/circular/i);
 assert.equal(g.calls.generate,1);
 assert.equal(g.queue().length,0);
});
