// SPDX-License-Identifier: MPL-2.0
// Select only built-in lower-resolution atlases. Leave mod asset URLs and saved preferences alone.
(()=>{
 'use strict';
 const mode=kd11Output.mode;
 if(mode==='desktop')return;
 const app=PIXIapp,shared=PIXI.Ticker.shared,screen=app.ticker;
 const cap=screen.maxFPS,normal=shared.maxFPS,battery=mode==='battery';
 const state=window.KDPlayPower={mode,active:battery?30:60,idle:battery?15:30,limit:0,wakes:0};
 function scale(){
  KDModelResolutionListIndex=KDResolutionListIndex=1;
  KDModelResolution=KDResolution=resolution=1;
  PIXI.settings.FILTER_RESOLUTION=app.renderer.resolution=1;
  app.renderer.resize(PIXIWidth,PIXIHeight);
 }
 scale();
 if(document.readyState!=='complete')addEventListener('load',scale,{once:true});
 const original=KDGetModelAtlasURL,folders=new Set(Object.keys(KDModelAtlases));
 KDGetModelAtlasURL=function(folder,mobile){
  return original.call(this,folder,mobile===undefined&&folders.has(folder)?true:mobile);
 };
 let until=0,lastTurn,lastScreen,rest=false;
 function wake(){
  until=performance.now()+1300;
  if(rest&&shared.maxFPS===30)shared.maxFPS=normal;
  if(rest)shared.last=screen.last=0;
  rest=false;
 }
 for(const event of ['keydown','pointerdown','pointermove','wheel','touchstart','focus','visibilitychange'])
  addEventListener(event,wake,{capture:true,passive:true});
 wake();
 shared.add(()=>{
  if(lastTurn!==KinkyDungeonCurrentTick||lastScreen!==KinkyDungeonDrawState){
   lastTurn=KinkyDungeonCurrentTick;lastScreen=KinkyDungeonDrawState;state.wakes++;wake();
  }
  const idle=performance.now()>=until;
  const rate=document.hidden?10:!document.hasFocus()?15:idle?state.idle:state.active;
  if(rate!==state.limit){
   state.limit=rate;
   screen.maxFPS=cap>0?Math.min(rate,cap):rate;
  }
  if(battery&&idle&&!rest&&(!normal||normal>30)&&shared.maxFPS===normal){shared.maxFPS=30;rest=true}
 });
})();
