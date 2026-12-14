// SPDX-License-Identifier: MPL-2.0
// KD 5.5.14. Adapted from Kinky Dungeon by Ada18980.
'use strict';

// Only KD's own fire-and-forget calls use this path. The public API returns
// a mutable object shared with the queue, so calls from mods and exports must
// always use the original function. Keep this function self-contained. It is
// inserted into the renderer as a single line to preserve KD's stack traces.
function makeSaveQueue(){
 const save=KinkyDungeonSaveGame, generate=KinkyDungeonGenerateSaveData;
 const {parse,stringify}=JSON;
 const {push,splice}=Array.prototype;
 const pending=new WeakMap();
 function compatible(q){
  return Array.isArray(q)&&Object.getPrototypeOf(q)===Array.prototype&&
   q.push===push&&q.splice===splice&&JSON.stringify===stringify&&JSON.parse===parse&&
   !Object.prototype.toJSON&&!Array.prototype.toJSON;
 }
 function enqueue(){
  if(KinkyDungeonSaveGame!==save||KinkyDungeonGenerateSaveData!==generate||
     KDSaveBusy||KDSaveQueue.length||!compatible(KDSaveQueue))return KinkyDungeonSaveGame();
  const text=JSON.stringify(KinkyDungeonGenerateSaveData());
  if(typeof text!=='string')return JSON.parse(text);
  if(KDGameData.TestState)return;
  const q=KDSaveQueue;
  if(q.length||!compatible(q)||!Object.isExtensible(q)){
   q.push(JSON.parse(text));
   return;
  }
  function materialize(value){
   pending.delete(read);
   const head=Object.getOwnPropertyDescriptor(q,0);
   if(head?.configurable&&head.get===read){
    Object.defineProperty(q,0,{value,writable:true,enumerable:true,configurable:true});
   }
   return value;
  }
  function read(){return materialize(parse(text))}
  Object.defineProperty(q,0,{get:read,set:materialize,enumerable:true,configurable:true});
  pending.set(read,text);
 }
 function drain(){
  const q=KDSaveQueue;
  if(q.length===1&&compatible(q)){
   const slot=Object.getOwnPropertyDescriptor(q,0);
   if(slot?.configurable&&pending.has(slot.get)){
    const text=pending.get(slot.get);
    q.length=0;
    pending.delete(slot.get);
    return text;
   }
  }
  return JSON.stringify(q.splice(0,1)[0]);
 }
 return {enqueue,drain};
}

// The host already checks the entire upstream bundle's hash. Require the
// original producer, consumer and statement count here too. A different
// layout or an upstream queue fix leaves the complete source untouched.
const producer=`let KDSaveQueue = [];
let KDSaveBusy = false;
function KinkyDungeonSaveGame(ToString = false) {
    let save = JSON.parse(JSON.stringify(KinkyDungeonGenerateSaveData()));
    if (!ToString && !KDGameData.TestState) {
        KDSaveQueue.push(save);
    }
    return save;
}`;
const consumer='let sd = JSON.stringify(KDSaveQueue.splice(0, 1)[0]);';
const call='KinkyDungeonSaveGame();';
function plan(source){
 // Find the exact sites before assembling a single replacement. Repeated
 // regex substitutions would copy the entire game bundle at startup.
 let block=producer,at=source.indexOf(block);
 if(at<0){
  block=producer.replaceAll('\n','\r\n');
  at=source.indexOf(block);
 }
 const drain=source.indexOf(consumer);
 if(at<0||drain<0||source.includes('RK5514SaveQueue')||
    source.includes(block,at+1)||source.includes(consumer,drain+1))return [];
 const edits=[];
 for(let i=source.indexOf(call);i>=0;i=source.indexOf(call,i+call.length)){
  const end=i+call.length;
  if(!/^[ \t]+$/.test(source.slice(source.lastIndexOf('\n',i)+1,i))||
     !/^\r?\n/.test(source.slice(end,end+2)))return [];
  edits.push([i,end,'RK5514SaveQueue.enqueue();']);
 }
 if(edits.length!==10)return [];
 const init=makeSaveQueue.toString().replace(/\s*\r?\n\s*/g,' ');
 edits.push([at+block.length,at+block.length,' const RK5514SaveQueue=('+init+')();'],
  [drain,drain+consumer.length,'let sd = RK5514SaveQueue.drain();']);
 return edits;
}
module.exports=function patch(source){
 const edits=plan(source);
 let result='',start=0;
 for(const [offset,end,text] of edits.sort((a,b)=>a[0]-b[0])){
  result+=source.slice(start,offset)+text;
  start=end;
 }
 return result+source.slice(start);
};
module.exports.plan=plan;
