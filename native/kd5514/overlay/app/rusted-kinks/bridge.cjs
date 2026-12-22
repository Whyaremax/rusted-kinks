// SPDX-License-Identifier: MPL-2.0
'use strict';
if(process.isMainFrame&&location.protocol==='file:'&&location.pathname.endsWith('/rk5514.html')){
 const {contextBridge,ipcRenderer}=require('electron');
 const startup=ipcRenderer.sendSync('rk-start');
 if(startup){
  contextBridge.exposeInMainWorld('rustedGraphics',{
   ...startup,...(startup.stream?{
    bridgeMod:()=>ipcRenderer.invoke('rk-bridge-mod'),
    archive:(i,offset)=>ipcRenderer.invoke('rk-archive',i,offset),
    catalog:()=>ipcRenderer.invoke('rk-catalog'),
    onImage:fn=>{ipcRenderer.on('rk-image',async(_,id,url)=>{
     let data=null;
     try{data=await fn(url)}catch(e){console.warn('PNG read failed',e)}
     ipcRenderer.send('rk-image-result',id,data);
    })}
   }:{}),save:value=>ipcRenderer.invoke('rk-options',value)
  });
  if(['native','dx12','vulkan'].includes(startup.running.renderer))contextBridge.exposeInMainWorld('kd11Output',{
   mode:startup.running.profile,
   ...(startup.windows?{fps:startup.running.fps,idleFrames:startup.running.idleFrames}:{}),
   ...(startup.nativeBackend==='dx11'?{
    timing:enable=>ipcRenderer.invoke('rk-frame-meter',enable)
   }:{}),
   bc7:!!startup.info?.bc7,
   onRefresh:fn=>{ipcRenderer.on('kd11-refresh',()=>fn())},
   packet:bytes=>ipcRenderer.invoke('kd11-packet',bytes),
   bounds:rects=>ipcRenderer.send('kd11-bounds',rects)
  });
 }
}
