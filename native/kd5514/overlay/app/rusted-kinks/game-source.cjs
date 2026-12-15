// SPDX-License-Identifier: MPL-2.0
'use strict';
const path=require('node:path');
const {readFileSync}=require('node:fs');
const {randomUUID,createHash}=require('node:crypto');

// The stock Pixi context requests the high-performance GPU and antialiasing
// before power.js can select the smaller canvas. These options are fixed
// when WebGL starts. Only change KD's own application in a verified build.
function batteryCanvas(bytes){
 const start='let resolution = KDResolutionList[KDGetResolutionIndex()];';
 const at=bytes.indexOf(start);
 if(at<0||bytes.includes(start,at+start.length))return [];
 const eol=bytes[at+start.length]===13?'\r\n':'\n';
 const stock=[start,'KinkyDungeonSetupCrashHandler();','var PIXIapp = new PIXI.Application({',
  '    antialias: true,',"    powerPreference: 'high-performance',",'    resolution: resolution,'].join(eol);
 if(bytes.indexOf(stock,at)!==at)return [];
 const replacement=stock.replace(start,'let resolution = 1;')
  .replace('antialias: true','antialias: false').replace('high-performance','low-power');
 return [[at,at+stock.length,replacement]];
}

// Plan against the UTF-8 bytes, decode only targeted functions and assemble
// one output buffer. Converting the entire bundle to a JS string forces a
// two-byte representation even for the many unchanged ASCII-only sections.
function patchBundle(bytes,stream,battery=false){
 let edits=[];
 try{
  const saves=require('./save-queue.cjs').plan(bytes);
  edits=require('./frame-patches.cjs').plan(bytes,saves);
 }catch(err){console.warn('Skipping incompatible KD performance changes',err)}
 if(battery)edits.push(...batteryCanvas(bytes));
 edits.push(...require('./loader.cjs').compatPlan(bytes));
 if(stream)edits.push(...require('./loader.cjs').plan(bytes));
 if(!edits.length)return bytes;
 let size=bytes.length,from=0;
 edits.sort((a,b)=>a[0]-b[0]);
 for(const [start,end,text] of edits){
  if(start<from||end<start||end>bytes.length)throw Error('Incompatible KD edits');
  size+=Buffer.byteLength(text)-(end-start);
  from=end;
 }
 const result=Buffer.allocUnsafe(size);
 let pos=0;
 from=0;
 for(const [start,end,text] of edits){
  pos+=bytes.copy(result,pos,from,start);
  pos+=result.write(text,pos,'utf8');
  from=end;
 }
 pos+=bytes.copy(result,pos,from);
 if(pos!==size)throw Error('Incomplete KD bundle');
 return result;
}

// Install only after main.cjs has accepted this exact upstream build.
// Keep the overlay in memory and leave out/main.js untouched.
module.exports=function gameSource(bundle,assets,script,battery=false){
 const {app,protocol}=require('electron');
 const root='rkasset://local/'+randomUUID()+'/';
 protocol.registerSchemesAsPrivileged([{scheme:'rkasset',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
 app.whenReady().then(()=>protocol.handle('rkasset',request=>{
  const stream=assets&&request.url===root+'game.js';
  if(stream||request.url===root+'base.js'){
   // Consume main.cjs's already verified bytes once. A reload must read
   // and verify the current file again and never pin the initial bundle.
   const bytes=script||readFileSync(path.join(app.getAppPath(),'out/main.js'));
   const verified=!!script||createHash('sha256').update(bytes).digest('hex')===bundle;
   script=undefined;
   const source=verified?patchBundle(bytes,stream,battery):bytes;
   return new Response(source,{headers:{'Content-Type':'application/javascript; charset=utf-8',
    'Access-Control-Allow-Origin':'null','Cache-Control':'no-store'}});
  }
  return assets?.route(request.url)||new Response(null,{status:404});
 }));
 return (html,stream)=>html.replace('<script src="./out/main.js"></script>',
  '<script crossorigin="anonymous" src="'+root+(stream&&assets?'game':'base')+'.js"></script>');
};
module.exports.patchBundle=patchBundle;
