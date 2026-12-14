// SPDX-License-Identifier: MPL-2.0
'use strict';
const {ipcMain,app}=require('electron');

const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const root='rkasset://local/'+randomUUID()+'/';
let prefix,archives,owner,serial=0;
const pending=new Map();
exports.install=check=>{
 ipcMain.handle('rk-bridge-mod',async e=>{
  check(e);
  const base='KDHybridBridge.zip',file=path.join(app.getAppPath(),'../../Mods',base);
  if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())return [];
  return [{base,file:await fs.promises.readFile(file)}];
 });
 // Keep IPC allocations bounded even when a single mod is tens of MiB.
 // Only indices from the current catalog can be read. Never join a path
 // supplied by the renderer or return bytes from a different file revision.
 const chunk=4*1024*1024;
 ipcMain.handle('rk-archive',async(e,index,offset)=>{
  check(e);
  const entry=Number.isSafeInteger(index)&&archives?.[index];
  if(!entry||!Number.isSafeInteger(offset)||offset<0||offset>=entry.size||offset%chunk)
   throw Error('Archive unavailable');
  const same=stat=>stat.isFile()&&stat.size===entry.size&&stat.mtimeMs===entry.mtimeMs&&
   stat.dev===entry.dev&&stat.ino===entry.ino;
  if(!same(await fs.promises.lstat(entry.file)))throw Error('Archive changed');
  const handle=await fs.promises.open(entry.file,'r');
  try{
   if(!same(await handle.stat()))throw Error('Archive changed');
   const data=Buffer.alloc(Math.min(chunk,entry.size-offset));
   for(let pos=0;pos<data.length;){
    const {bytesRead}=await handle.read(data,pos,data.length-pos,offset+pos);
    if(!bytesRead)throw Error('Truncated archive');
    pos+=bytesRead;
   }
   if(archives[index]!==entry||!same(await handle.stat()))throw Error('Archive changed');
   return data;
  }finally{await handle.close()}
 });
 ipcMain.handle('rk-catalog',e=>{
  check(e);
  const dir=path.join(app.getAppPath(),'../../Mods');
  const files=fs.readdirSync(dir,{withFileTypes:true}).filter(f=>f.name.endsWith('.zip'));
  if(files.some(f=>!f.isFile()))throw Error('Use standard loader for linked files');
  archives=files.map(f=>{
   const file=path.join(dir,f.name),stat=fs.lstatSync(file);
   if(!stat.isFile())throw Error('Use standard loader for linked files');
   const {size,mtimeMs,dev,ino}=stat;
   return {file,size,mtimeMs,dev,ino};
  });
  prefix??=root+randomUUID()+'/';
  owner=e.sender;
  return {prefix,files:files.map(f=>f.name),sizes:archives.map(a=>a.size),chunk};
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
