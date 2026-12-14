// SPDX-License-Identifier: MPL-2.0
'use strict';
// Drive the real startup and preload scripts. Only the Electron host, KD files
// and native addon are stand-ins. Rendering is exercised in vulkan/smoke.cjs.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events'),{pathToFileURL}=require('node:url');
const options=require('./overlay/app/rusted-kinks/options.cjs');
const dir=path.join(__dirname,'overlay/app/rusted-kinks');
const html=['Game/pixi.min.js','Scripts/lib/pixi-filters.js','./out/main.js']
 .map(file=>'<script src="'+file+'"></script>').join('');
const bundle='2142f55f0d58cbeb9136a061cdb76e7b856a7eb6716d10643b9ab97061267bab';

async function launch({platform='linux',display=':1',renderer='native',profile='desktop',
                       fail=false,xid=1024}={}){
 const root=path.dirname(dir),calls=[],addons=[],switches={},preloads=[],api={};
 const prefs={read:()=>({...options.defaults,renderer,profile,samples:16}),save:x=>x};
 const app=Object.assign(new EventEmitter(),{
  getAppPath:()=>root,getPath:()=>root,whenReady:()=>Promise.resolve(),
  commandLine:{removeSwitch:key=>delete switches[key],appendSwitch:(key,v)=>switches[key]=v}
 });
 const win=Object.assign(new EventEmitter(),{
  getNativeWindowHandle(){
   const handle=Buffer.alloc(8);handle.writeUInt32LE(xid);handle.writeUInt32LE(1234,4);
   return handle;
  },
  webContents:Object.assign(new EventEmitter(),{mainFrame:{url:pathToFileURL(path.join(root,'rk5514.html')).href}}),
  loadFile:file=>file
 });
 const ipcMain=new EventEmitter(),handlers=new Map();
 ipcMain.handle=(key,callback)=>handlers.set(key,callback);
 const sender={sender:win.webContents,senderFrame:win.webContents.mainFrame};
 const electron={
  app,ipcMain,protocol:{},session:{defaultSession:platform==='linux'?
   {registerPreloadScript:({type,filePath})=>{assert.equal(type,'frame');preloads.push(filePath)}}:
   {getPreloads:()=>[],setPreloads:list=>preloads.push(...list)}},
  ipcRenderer:{
   sendSync(key){const event={...sender};ipcMain.emit(key,event);return event.returnValue},
   send:(key,v)=>ipcMain.emit(key,sender,v),
   invoke:(key,v)=>handlers.get(key)(sender,v)
  },
  contextBridge:{exposeInMainWorld:(key,v)=>api[key]=v}
 };
 function load(key){
  if(key==='electron')return electron;
  if(key==='node:fs')return {readFileSync:()=>html};
  if(key==='node:crypto')return {createHash:()=>({update:()=>({digest:()=>bundle})})};
  if(key==='./options.cjs')return {...options,preferences:()=>prefs};
  if(key==='../electron.js')return {};
  if(key.endsWith('.node')){
   addons.push(key);
   return (op,bytes)=>{
    calls.push([op,bytes&&Buffer.from(bytes)]);
    if(op===0&&fail&&bytes.readUInt32LE(16)!==4)throw Error('unavailable');
    return op===8?0:{adapter:'test GPU'};
   };
  }
  return require(key);
 }
 const context={require:load,__dirname:dir,Buffer,Uint8Array,console:{warn(){}},
  process:{platform,arch:'x64',isMainFrame:true,env:{DISPLAY:display}},
  location:{protocol:'file:',pathname:'/rk5514.html'}};
 vm.runInNewContext(fs.readFileSync(path.join(dir,'main.cjs'),'utf8'),context);
 await Promise.resolve();
 assert.deepEqual(preloads,[path.join(dir,'bridge.cjs')]);
 app.emit('browser-window-created',null,win);
 assert.equal(win.loadFile('index.html'),'rk5514.html');
 vm.runInNewContext(fs.readFileSync(preloads[0],'utf8'),context);
 return {calls,addons,switches,win,...api};
}
test('Linux Vulkan uses X11, passes the XID and routes scene calls to the Linux addon',async()=>{
 const {calls,addons,switches,win,rustedGraphics:g,kd11Output:out}=await launch();
 assert.deepEqual(switches,{'ozone-platform':'x11'});
 assert.deepEqual(addons,['./kdvk.node']);
 assert.equal(g.nativeBackend,'vulkan');
 assert.match(g.page,/rusted-kinks\/scene.js/);
 assert.equal(out.mode,'desktop');
 assert.equal(calls[0][1].length,24);
 assert.deepEqual([0,4,8,12,16,20].map(i=>calls[0][1].readUInt32LE(i)),[1024,0,4000,2000,1,0]);
 await out.packet(new Uint8Array([3,2,1,0]));
 out.bounds([0,0,400,200]);win.emit('resize');win.emit('closed');
 assert.deepEqual(calls.map(c=>c[0]),[0,8,1,2,7,6]);
 assert.deepEqual([...calls[2][1]],[3,2,1,0]);
 assert.equal(calls[3][1].readInt32LE(12),200);
});
test('Linux preserves Pixi on Wayland, invalid parent handles or failed Vulkan initialization',async()=>{
 for(const opts of [{display:''},{xid:0},{fail:true},{renderer:'pixi'},{renderer:'on12'}]){
  const {calls,addons,switches,rustedGraphics:g,kd11Output}=await launch(opts);
  assert.equal(g.running.renderer,'pixi');
  assert.match(g.page,/Game\/pixi.min.js/);
  assert.equal(kd11Output,undefined);
  if(opts.display===''||opts.renderer)assert.deepEqual(switches,{});
  assert.deepEqual(addons,opts.fail?['./kdvk.node']:[]);
  assert.deepEqual(calls.map(c=>c[0]),opts.fail?[0,6]:[]);
  const saved=await g.save({...options.defaults,renderer:'on12',samples:16});
  assert.equal(saved.renderer,'pixi');assert.equal(saved.samples,1);assert.equal(saved.portraits,false);
 }
});
test('Windows keeps DX11 AA fallback and 11 on 12 selection',async()=>{
 const {calls,addons,switches,rustedGraphics:g}=await launch({platform:'win32',profile:'laptop',fail:true});
 assert.equal(g.nativeBackend,'dx11');
 assert.deepEqual(switches,{'use-gl':'angle','use-angle':'d3d11'});
 assert.deepEqual(addons,['./kd11-aa.node']);
 assert.deepEqual(calls.map(c=>c[1].readUInt32LE(16)),[16,4]);
 assert.deepEqual([4,8,12,20].map(i=>calls[0][1].readUInt32LE(i)),[1234,2000,1000,1]);
 const pixi=await launch({platform:'win32',renderer:'on12'});
 assert.equal(pixi.switches['use-angle'],'d3d11on12');
 assert.deepEqual(pixi.addons,[]);
});
