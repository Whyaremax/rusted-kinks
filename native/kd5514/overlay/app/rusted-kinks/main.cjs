// SPDX-License-Identifier: MPL-2.0
'use strict';
const {app,ipcMain,dialog,session,net}=require('electron');
const {readFileSync,existsSync}=require('node:fs');
const {createHash}=require('node:crypto');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {defaults,preferences,page,validate}=require('./options.cjs');

const root=app.getAppPath();
const sha=file=>createHash('sha256').update(readFileSync(path.join(root,file))).digest('hex');
const supported=new Set([
 '2142f55f0d58cbeb9136a061cdb76e7b856a7eb6716d10643b9ab97061267bab',
 '9278bc3df9bce14dd8a7d23d1f57875a55f2455377409b88df84bdf6660291cc'
]);
function install(){
 if(process.platform!=='win32'||process.arch!=='x64')return;
 const bundle=sha('out/main.js');
 if(!supported.has(bundle))return;
 const prefs=preferences(app.getPath('userData'));
 const requested=prefs.read(),running={...requested};
 const html=readFileSync(path.join(root,'index.html'),'utf8');
 page(html,running);
 const url=pathToFileURL(path.join(root,'rk5514.html')).href;
 let win,dx,info,active=false,failed=false;
 function check(e){
  if(!active||e.sender!==win.webContents||e.senderFrame!==e.sender.mainFrame||e.senderFrame.url!==url)
   throw Error('Not the game window');
 }
 function closeNative(){
  if(dx){const release=dx;dx=undefined;release(6)}
 }
 function fail(err){
  if(failed)return;
  failed=true;
  try{prefs.save(defaults)}catch{}
  dialog.showErrorBox('Rusted Kinks',String(err.message||err)+'\nReopen KD to try the default graphics mode.');
  app.exit(1);
 }
 for(const [name,value] of [['use-gl','angle'],['use-angle',running.renderer==='on12'?'d3d11on12':'d3d11']]){
  app.commandLine.removeSwitch(name);
  app.commandLine.appendSwitch(name,value);
 }
 const streaming=running.renderer==='native'&&process.env.RK_STREAM!=='0'&&typeof require('electron').protocol.handle==='function';
 const assets=streaming?require('./archives.cjs'):null;
 const sourcePage=typeof require('electron').protocol.handle==='function'?
  require('./game-source.cjs')(bundle,assets):html=>html;
 if(assets)assets.install(check);
 app.whenReady().then(()=>{
  const s=session.defaultSession;
  s.setPreloads([...s.getPreloads(),path.join(__dirname,'bridge.cjs')]);
 });
 ipcMain.on('rk-start',(e)=>{
  try{
   check(e);
   e.returnValue={stream:streaming&&running.renderer==='native',requested,running,info,page:sourcePage(page(html,running),running.renderer==='native')};
  }catch(err){e.returnValue=null;console.error(err)}
 });
 ipcMain.handle('rk-options',(e,value)=>{check(e);return prefs.save(value)});
 ipcMain.handle('kd11-packet',async(e,data)=>{
  check(e);
  if(!dx||!(data instanceof Uint8Array)||!data.length||data.length>128*1024*1024)throw Error('Invalid graphics packet');
  try{
   while(active&&dx(8)>=2)await new Promise(done=>setTimeout(done,2));
   check(e);
   return dx(1,Buffer.from(data.buffer,data.byteOffset,data.byteLength));
  }catch(err){if(active)fail(err);throw err}
 });
 ipcMain.on('kd11-bounds',(e,list)=>{
  if(!active||!dx||!Array.isArray(list)||list.length<4||list.length>4096||list.length%4||
     list.some(v=>!Number.isFinite(v)||Math.abs(v)>32768))return;
  try{check(e);dx(2,Buffer.from(Int32Array.from(list).buffer))}catch(err){fail(err)}
 });
 app.once('browser-window-created',(_,window)=>{
  win=window;
  const load=win.loadFile.bind(win);
  win.loadFile=(file,opts)=>{
   if(file!=='index.html'||active)return load(file,opts);
   active=true;
   if(running.renderer==='native'){
    try{
     dx=require('./kd11-aa.node');
     const scale=running.profile==='desktop'?2:1;
     const args=Buffer.alloc(24);
     win.getNativeWindowHandle().copy(args,0,0,8);
     args.writeUInt32LE(2000*scale,8);args.writeUInt32LE(1000*scale,12);
     args.writeUInt32LE(running.samples,16);args.writeUInt32LE(Number(running.portraits),20);
     try{info=dx(0,args)}catch(err){
      if(running.samples!==16)throw err;
      if(running.samples===16)args.writeUInt32LE(4,16);
      info=dx(0,args);
     }
    }catch(err){
     closeNative();running.renderer='pixi';
     console.warn('Rusted Kinks is using Pixi for this session.',err);
    }
   }
   return load('rk5514.html',opts);
  };
  for(const event of ['restore','show','resize','enter-full-screen','leave-full-screen'])
   win.on(event,()=>{if(active&&dx)dx(7)});
  win.webContents.on('before-input-event',(e,key)=>{
   if(key.type!=='keyDown'||key.key!=='F8'||key.isAutoRepeat)return;
   e.preventDefault();
   const choice=dialog.showMessageBoxSync(win,{type:'question',title:'Rusted Kinks',
    message:'Reset graphics to PixiJS and Desktop on next launch?',buttons:['Cancel','Reset graphics'],
    cancelId:0,defaultId:0});
   if(choice===1)prefs.save({...prefs.read(),renderer:'pixi',profile:'desktop',});
  });
  win.once('closed',()=>{active=false;closeNative()});
 });
}
try{install()}catch(err){console.warn('Rusted Kinks is inactive on this build.',err)}
// Leave the installed host, preload, permissions and profile paths in charge.
require('../electron.js');
