// SPDX-License-Identifier: MPL-2.0
'use strict';
if(process.isMainFrame&&location.protocol==='file:'&&location.pathname.endsWith('/rk5514.html')){
 const {contextBridge,ipcRenderer}=require('electron');
 const startup=ipcRenderer.sendSync('rk-start');
 if(startup){
  contextBridge.exposeInMainWorld('rustedGraphics',{
   ...startup,save:value=>ipcRenderer.invoke('rk-options',value)
  });
  if(startup.running.renderer==='native')contextBridge.exposeInMainWorld('kd11Output',{
   mode:startup.running.profile,
   packet:bytes=>ipcRenderer.invoke('kd11-packet',bytes),
   bounds:rects=>ipcRenderer.send('kd11-bounds',rects)
  });
 }
}
