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
                       fail=false,missing=false,xid=1024,bc7=false,leanUI=true,samples=16,source=false}={}){
 const root=path.dirname(dir),calls=[],addons=[],switches={},preloads=[],api={};
 const prefs={read:()=>({...options.defaults,renderer,profile,samples,bc7,leanUI}),save:x=>x};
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
  app,ipcMain,protocol:source?{handle(){}}:{},session:{defaultSession:platform==='linux'?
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
  if(key==='./game-source.cjs')return (_,assets,script,battery)=>{
   api.sourceBattery=battery;
   return html=>html;
  };
  if(key==='../electron.js')return {};
  if(key.endsWith('.node')){
   addons.push(key);
   if(missing)throw Error('Unavailable driver or module');
   return (op,bytes)=>{
    calls.push([op,bytes&&Buffer.from(bytes)]);
    if(op===0&&fail&&(platform==='linux'||bytes.readUInt32LE(16)!==1))throw Error('unavailable');
    return op===8?0:{adapter:'test GPU',gpuTiming:0};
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
 assert.deepEqual([0,4,8,12,16,20].map(i=>calls[0][1].readUInt32LE(i)),[1024,0,4000,2000,16,0]);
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
  assert.deepEqual(calls.map(c=>c[0]),opts.fail?[0,0,6]:[]);
  const saved=await g.save({...options.defaults,renderer:'on12',samples:16});
  assert.equal(saved.renderer,'pixi');assert.equal(saved.samples,16);assert.equal(saved.portraits,false);
 }
});
test('frame timing uses a boolean switch and separate read on DX11 only',async()=>{
 const {calls,kd11Output:out}=await launch({platform:'win32'});
 await out.timing(true);await out.timing();await out.timing(false);
 assert.deepEqual(calls.map(c=>c[0]),[0,10,5,10]);
 assert.deepEqual([...calls[1][1]],[1,0,0,0]);
 assert.deepEqual([...calls[3][1]],[0,0,0,0]);
 assert.throws(()=>out.timing(2),/Invalid frame meter/);
 assert.equal((await launch()).kd11Output.timing,undefined);
});
test('Windows keeps DX11 AA fallback and 11 on 12 selection',async()=>{
 const {calls,addons,switches,rustedGraphics:g}=await launch({platform:'win32',profile:'laptop',fail:true});
 assert.equal(g.nativeBackend,'dx11');
 assert.deepEqual(switches,{'use-gl':'angle','use-angle':'d3d11','disable-gpu-compositing':undefined});
 assert.deepEqual(addons,['./kd11-aa.node']);
 assert.deepEqual(calls.map(c=>c[1].readUInt32LE(16)),[16,1]);
 assert.deepEqual([4,8,12,20].map(i=>calls[0][1].readUInt32LE(i)),[1234,2000,1000,1]);
 const pixi=await launch({platform:'win32',renderer:'on12'});
 assert.equal(pixi.switches['use-angle'],'d3d11on12');
 assert.deepEqual(pixi.addons,[]);
});
test('the native bridge requests a single-sampled SSAA grid on both platforms',async()=>{
 for(const platform of ['win32','linux']){
  const {calls}=await launch({platform,samples:'ss3'});
  assert.equal(calls[0][1].length,32);
  assert.deepEqual([16,20,28].map(i=>calls[0][1].readUInt32LE(i)),[1,0,3]);
 }
});
test('battery skips runtime AA allocations and preserves preferences for later launches',async()=>{
 for(const platform of ['win32','linux']){
  for(const samples of [8,'ss4']){
   const {calls,rustedGraphics:g}=await launch({platform,samples,profile:'battery'});
   const args=calls[0][1];
   assert.equal(args.length,24);
   assert.deepEqual([8,12,16,20].map(offset=>args.readUInt32LE(offset)),[2000,1000,1,0]);
   assert.equal(g.requested.samples,samples);
   assert.equal(g.requested.portraits,platform==='win32');
   assert.equal(g.running.samples,1);
   assert.equal(g.running.portraits,false);
   const saved=await g.save({...g.requested,profile:'desktop'});
   assert.equal(saved.samples,samples);
   assert.equal(saved.portraits,platform==='win32');
  }
 }
});
test('only the battery profile requests the Pixi power hint',async()=>{
 for(const profile of ['desktop','laptop','battery']){
  const {sourceBattery,rustedGraphics:g}=await launch({platform:'win32',renderer:'pixi',profile,source:true});
  assert.equal(sourceBattery,profile==='battery');
  assert.equal(g.requested.profile,profile);
  assert.equal(g.running.renderer,'pixi');
 }
});
test('BC7 keeps the SSAA grid and the reserved word on both platforms',async()=>{
 for(const platform of ['win32','linux']){
  for(const samples of [4,'ss3']){
   const {calls}=await launch({platform,samples,bc7:true});
   assert.equal(calls[0][1].length,36);
   assert.deepEqual([16,24,28,32].map(i=>calls[0][1].readUInt32LE(i)),samples===4?[4,0,1,1]:[1,0,3,1]);
  }
 }
});
test('software composition is scoped to native Windows and can be disabled',async()=>{
 for(const args of [{platform:'linux'},{platform:'win32',renderer:'pixi'},{platform:'win32',renderer:'on12'},{platform:'win32',leanUI:false}]){
  const {switches}=await launch(args);
  assert(!Object.hasOwn(switches,'disable-gpu-compositing'));
 }
 const {switches}=await launch({platform:'win32'});
 assert(Object.hasOwn(switches,'disable-gpu-compositing'));
 assert(!Object.hasOwn(switches,'disable-gpu'));
});

test('Windows DX12 and Vulkan load their own addon and keep the full HWND',async()=>{
 for(const [renderer,addon] of [['dx12','./kd12.node'],['vulkan','./kdvk.node']]){
  const {calls,addons,switches,rustedGraphics:g,kd11Output:out}=await launch({platform:'win32',renderer,samples:4,bc7:true});
  assert.equal(g.windows,true);assert.equal(g.nativeBackend,renderer);
  assert.equal(g.running.renderer,renderer);
  assert.equal(g.requested.portraits,true);assert.equal(g.running.portraits,false);
  assert.equal(g.running.samples,4);
  assert.deepEqual(addons,[addon]);
  assert.equal(switches['use-angle'],'d3d11');
  assert.deepEqual([0,4,8,12,16,20,28,32].map(i=>calls[0][1].readUInt32LE(i)),[1024,1234,4000,2000,4,0,1,1]);
  assert(g.page.includes('rusted-kinks/scene.js')&&!g.page.includes('pixi.min.js'));
  assert.equal(out.fps,60);assert.equal(out.timing,undefined);assert.equal(out.idleFrames,false);
  await out.packet(new Uint8Array([1,2,3,4]));
  assert.deepEqual(calls.map(c=>c[0]),[0,8,1]);
  const fallback=await launch({platform:'win32',renderer,fail:true,samples:4});
  assert.deepEqual(fallback.calls.map(c=>c[1].readUInt32LE(16)),[4,1]);
  const linux=await launch({renderer});
  assert.deepEqual(linux.addons,['./kdvk.node']);assert.equal(linux.rustedGraphics.running.renderer,'native');
 }
});

test('missing Windows drivers fall back to PixiJS without overwriting the requested renderer',async()=>{
 for(const renderer of ['dx12','vulkan']){
  const {rustedGraphics:g,kd11Output}=await launch({platform:'win32',renderer,missing:true});
  assert.equal(g.running.renderer,'pixi');assert.equal(g.requested.renderer,renderer);
  assert(g.page.includes('Game/pixi.min.js'));assert(!g.page.includes('rusted-kinks/scene.js'));
  assert.equal(kd11Output,undefined);
 }
});
