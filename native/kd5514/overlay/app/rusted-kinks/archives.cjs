// SPDX-License-Identifier: MPL-2.0
'use strict';
const {ipcMain,app}=require('electron');

const fs=require('node:fs'),path=require('node:path');
const {protocol}=require('electron');
const {randomUUID}=require('node:crypto');
const root='rkasset://local/'+randomUUID()+'/';
protocol.registerSchemesAsPrivileged([{scheme:'rkasset',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
exports.page=html=>html.replace('./out/main.js',root+'game.js');
app.whenReady().then(()=>protocol.handle('rkasset',request=>{
 if(request.url===root+'game.js'){
  const original=fs.readFileSync(path.join(app.getAppPath(),'out/main.js'),'utf8');
  return new Response(require('./loader.cjs')(original),{headers:{'Content-Type':'application/javascript'}});
 }
 return exports.route(request.url)||new Response(null,{status:404});
}));
let prefix,archives,owner,serial=0;
const pending=new Map();
exports.install=check=>{
 ipcMain.handle('rk-bridge-mod',async e=>{
  check(e);
  const base='KDHybridBridge.zip',file=path.join(app.getAppPath(),'../../Mods',base);
  if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())return [];
  return [{base,file:await fs.promises.readFile(file)}];
 });
 ipcMain.handle('rk-archive',async(e,index)=>{
  check(e);
  const file=Number.isSafeInteger(index)&&archives?.[index];
  if(!file||!fs.lstatSync(file).isFile())throw Error('Archive unavailable');
  return fs.promises.readFile(file);
 });
 ipcMain.handle('rk-catalog',e=>{
  check(e);
  const dir=path.join(app.getAppPath(),'../../Mods');
  const files=fs.readdirSync(dir,{withFileTypes:true}).filter(f=>f.name.endsWith('.zip'));
  if(files.some(f=>!f.isFile()))throw Error('Use standard loader for linked files');
  archives=files.map(f=>path.join(dir,f.name));
  prefix??=root+randomUUID()+'/';
  owner=e.sender;
  return {prefix,files:files.map(f=>f.name)};
 });
 ipcMain.on('rk-image-result',(e,id,data)=>{
  check(e);
  if(data===null||data instanceof Uint8Array)pending.get(id)?.(data);
 });
};
exports.route=url=>{
 if(!prefix||!url.startsWith(prefix))return;
 const key=url.slice(prefix.length);
 if(!/^\d+\.png$/.test(key)||owner.isDestroyed())return new Response(null,{status:404});
 return new Promise(resolve=>{
  const id=++serial;
  const finish=bytes=>{
   clearTimeout(timer);pending.delete(id);
   // Some animated mod sprites use a .png filename for GIF data.
   const gif=bytes?.length>=6&&bytes[0]===71&&bytes[1]===73&&bytes[2]===70&&
    bytes[3]===56&&(bytes[4]===55||bytes[4]===57)&&bytes[5]===97;
   resolve(bytes?new Response(bytes,{headers:{'Content-Type':gif?'image/gif':'image/png','Cache-Control':'no-store','Access-Control-Allow-Origin':'null'}}):new Response(null,{status:404}));
  };
  const timer=setTimeout(()=>finish(null),30000);
  pending.set(id,finish);
  try{owner.send('rk-image',id,url)}catch{finish(null)}
 });
};
