// SPDX-License-Identifier: MPL-2.0
'use strict';
const {app,ipcMain,dialog,session}=require('electron');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {defaults,effective,preferences,page,validate,isNative}=require('./options.cjs');

const root=app.getAppPath();
const supported=new Set([
 // KD Hybrid's 5.5.14 source-mode install, with archive hooks already in place.
 'cae7b1072ad36ea9fa107ab63cd43fe0ea05fa89b65133e978e733e637713076',
 '2142f55f0d58cbeb9136a061cdb76e7b856a7eb6716d10643b9ab97061267bab',
 '9278bc3df9bce14dd8a7d23d1f57875a55f2455377409b88df84bdf6660291cc'
]);
function install(){
 const linux=process.platform==='linux';
 if((!linux&&process.platform!=='win32')||process.arch!=='x64')return;
 let script=readFileSync(path.join(root,'out/main.js'));
 const bundle=createHash('sha256').update(script).digest('hex');
 if(!supported.has(bundle))return;
 const prefs=preferences(app.getPath('userData'));
 const available=value=>linux?{...value,renderer:value.renderer==='on12'?'pixi':isNative(value.renderer)?'native':'pixi',
  portraits:false}:value.samples===64?{...value,samples:32}:value;
 const requested=available(prefs.read()),running=effective(requested);
 const nativeBackend=linux||requested.renderer==='vulkan'?'vulkan':requested.renderer==='dx12'?'dx12':'dx11';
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
 if(linux){
  // Vulkan presents into an X11 child. Leave Pixi's normal Wayland path alone.
  if(isNative(running.renderer)){
   if(process.env.DISPLAY){
    app.commandLine.removeSwitch('ozone-platform');
    app.commandLine.appendSwitch('ozone-platform','x11');
   }else{
    running.renderer='pixi';
    console.warn('Rusted Kinks needs X11 or XWayland for Vulkan. Using PixiJS.');
   }
  }
 }else{
  for(const [name,value] of [['use-gl','angle'],['use-angle',running.renderer==='on12'?'d3d11on12':'d3d11']]){
   app.commandLine.removeSwitch(name);
   app.commandLine.appendSwitch(name,value);
  }
 }
 // The native child window presents the game itself. Only Chromium's
 // surrounding page needs software composition. Leave WebGL available.
 if(!linux&&isNative(running.renderer)&&running.leanUI)
  app.commandLine.appendSwitch('disable-gpu-compositing');
 const streaming=isNative(running.renderer)&&process.env.RK_STREAM!=='0'&&typeof require('electron').protocol.handle==='function';
 const assets=streaming?require('./archives.cjs'):null;
 const sourcePage=typeof require('electron').protocol.handle==='function'?
  require('./game-source.cjs')(bundle,assets,script,running.profile==='battery'):html=>html;
 script=null;
 if(assets)assets.install(check);
 app.whenReady().then(()=>{
  const s=session.defaultSession,filePath=path.join(__dirname,'bridge.cjs');
  if(typeof s.registerPreloadScript==='function')s.registerPreloadScript({type:'frame',filePath});
  else s.setPreloads([...s.getPreloads(),filePath]);
 });
 ipcMain.on('rk-start',(e)=>{
  try{
   check(e);
   e.returnValue={stream:streaming&&isNative(running.renderer),requested,running,nativeBackend,windows:!linux,info,
    page:sourcePage(page(html,running),isNative(running.renderer))};
  }catch(err){e.returnValue=null;console.error(err)}
 });
 ipcMain.handle('rk-options',(e,value)=>{check(e);return prefs.save(available(validate(value)))});
 if(!linux)ipcMain.handle('rk-frame-meter',(e,enable)=>{
  check(e);
  if(!dx||info?.gpuTiming===undefined)throw Error('DX11 frame timing unavailable');
  if(enable===undefined)return dx(5);
  if(typeof enable!=='boolean')throw Error('Invalid frame meter option');
  return dx(10,Buffer.from([Number(enable),0,0,0]));
 });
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
   if(isNative(running.renderer)){
    try{
     const scale=running.profile==='desktop'?2:1;
     const grid=typeof running.samples==='string'?Number(running.samples.slice(2)):1;
     const args=Buffer.alloc(running.bc7?36:grid>1?32:24);
     const handle=win.getNativeWindowHandle();
     if(linux){
      // Electron supplies a 32-bit XID. Zero selects offscreen tests only.
      const xid=handle.readUInt32LE(0);
      if(!xid)throw Error('Missing X11 parent window');
      args.writeUInt32LE(xid,0);
     }else handle.copy(args,0,0,8);
     args.writeUInt32LE(2000*scale,8);args.writeUInt32LE(1000*scale,12);
     args.writeUInt32LE(grid>1?1:running.samples,16);
     args.writeUInt32LE(Number(grid===1&&running.portraits),20);
     if(args.length>=32)args.writeUInt32LE(grid,28);
     if(running.bc7)args.writeUInt32LE(1,32);
     dx=nativeBackend==='vulkan'?require('./kdvk.node'):
        nativeBackend==='dx12'?require('./kd12.node'):require('./kd11-aa.node');
     try{info=dx(0,args)}catch(err){
      if(running.samples===1&&!running.bc7)throw err;
      // A driver can reject an allocation after the initial budget check.
      console.warn('Retrying native graphics with AA and BC7 off.',err);
      args.fill(0,16);args.writeUInt32LE(1,16);
      info=dx(0,args.subarray(0,24));
     }
    }catch(err){
     try{closeNative()}catch(cleanup){console.warn('Native graphics cleanup failed',cleanup)}
     running.renderer='pixi';
     console.warn('Rusted Kinks is using Pixi for this session.',err);
    }
   }
   return load('rk5514.html',opts);
  };
  for(const event of ['restore','show','resize','enter-full-screen','leave-full-screen'])
   win.on(event,()=>{if(active&&dx){dx(7);win.webContents.send?.('kd11-refresh')}});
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
