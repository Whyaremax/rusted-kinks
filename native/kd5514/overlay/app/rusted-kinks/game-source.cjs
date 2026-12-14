// SPDX-License-Identifier: MPL-2.0
'use strict';
const {app,protocol}=require('electron');
const path=require('node:path');
const {readFileSync}=require('node:fs');
const {randomUUID,createHash}=require('node:crypto');

// Install only after main.cjs has accepted this exact upstream build.
// Keep the overlay in memory and leave out/main.js untouched.
module.exports=function gameSource(bundle,assets){
 const root='rkasset://local/'+randomUUID()+'/';
 protocol.registerSchemesAsPrivileged([{scheme:'rkasset',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
 app.whenReady().then(()=>protocol.handle('rkasset',request=>{
  const stream=assets&&request.url===root+'game.js';
  if(stream||request.url===root+'base.js'){
   const bytes=readFileSync(path.join(app.getAppPath(),'out/main.js'));
   let source=bytes.toString('utf8');
   if(createHash('sha256').update(bytes).digest('hex')===bundle){
    try{
     source=require('./frame-patches.cjs')(source);
     source=require('./save-queue.cjs')(source);
    }catch(err){console.warn('Skipping incompatible KD performance changes',err)}
    if(stream)source=require('./loader.cjs')(source);
   }
   return new Response(source,{headers:{'Content-Type':'application/javascript; charset=utf-8',
    'Access-Control-Allow-Origin':'null','Cache-Control':'no-store'}});
  }
  return assets?.route(request.url)||new Response(null,{status:404});
 }));
 return (html,stream)=>html.replace('<script src="./out/main.js"></script>',
  '<script crossorigin="anonymous" src="'+root+(stream&&assets?'game':'base')+'.js"></script>');
};
