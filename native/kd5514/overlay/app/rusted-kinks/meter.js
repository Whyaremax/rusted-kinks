// SPDX-License-Identifier: MPL-2.0
// The native child window makes room for this Chromium overlay in bounds().
// The meter itself never dirties the game's draw list.
(()=>{
 'use strict';
 if(typeof kd11Output==='undefined'||!kd11Output.timing||!window.KDNative)return;
 const diag=window.KDNative;
 let node,previous,timer,session=0;
 function paint(stats){
  const now={t:performance.now(),ticks:diag.updates,work:diag.updateMs,
   frames:stats.frames,samples:stats.gpuSamples,gpu:stats.gpuMs,draws:stats.gpuDraws};
  const old=previous;previous=now;
  if(!old||now.t<=old.t)return;
  const rate=1000/(now.t-old.t),ticks=now.ticks-old.ticks;
  const samples=now.samples-old.samples,frames=now.frames-old.frames;
  const timing=samples>0?(now.gpu-old.gpu)/samples:null;
  const gpu=stats.gpuTiming!==1?'unavailable':timing!==null?timing.toFixed(2)+' ms':frames?'pending':'idle';
  const draws=samples>0?Math.round((now.draws-old.draws)/samples):'–';
  const text=Math.round(frames*rate)+' FPS   '+Math.round(ticks*rate)+' updates/s\n'+
   'Update '+(ticks?((now.work-old.work)/ticks).toFixed(2)+' ms':'idle')+'   GPU '+gpu+'\n'+
   'Draws '+draws+'   Textures '+Math.round(stats.textureBytes/1048576)+' MiB';
  if(node.textContent!==text)node.textContent=text;
 }
 async function sample(token,start){
  try{
   const stats=await kd11Output.timing(start?true:undefined);
   if(session!==token)return;
   paint(stats);
   timer=setTimeout(()=>sample(token,false),1000);
  }catch(err){
   if(session===token)node.textContent='Timing unavailable\nF9 to close';
  }
 }
 function toggle(){
  session++;
  if(node){
   clearTimeout(timer);
   node.remove();node=null;previous=null;diag.measuring=false;
   kd11Output.timing(false).catch(()=>{});
  }else{
   node=document.createElement('div');
   node.id='rk-frame-meter';
   node.style.cssText='position:fixed;left:10px;top:10px;z-index:2147483646;box-sizing:border-box;'+
    'width:292px;max-width:96vw;height:76px;padding:8px 12px;overflow:hidden;pointer-events:none;'+
    'font:13px/20px Consolas,monospace;text-align:left;white-space:pre;user-select:none;'+
    'color:#eaf4ff;background:#131a24;border-left:3px solid #ffcb63';
   node.textContent='Measuring frames…';
   document.body.appendChild(node);
   diag.measuring=true;
   sample(session,true);
  }
  diag.meter.visible=!!node;
  diag.refreshBounds();
  return true;
 }
 diag.meter={toggle,visible:false};
 addEventListener('keydown',event=>{
  if(event.key!=='F9'||event.repeat||event.ctrlKey||event.shiftKey||event.altKey||event.metaKey)return;
  event.preventDefault();toggle();
 },true);
})();
