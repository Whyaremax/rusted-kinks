// SPDX-License-Identifier: MPL-2.0
// Runtime-only presets shared by Pixi and the native display list.
(()=>{
 'use strict';
 const native=typeof kd11Output!=='undefined';
 if(native&&kd11Output.mode==='desktop'&&[0,90,120,144].includes(kd11Output.fps)&&typeof PIXIapp!=='undefined'){
  for(const ticker of [PIXI.Ticker.shared,PIXIapp.ticker])
   if(ticker.maxFPS===60)ticker.maxFPS=kd11Output.fps;
 }
 const mode=native?kd11Output.mode:document.currentScript?.dataset?.mode||globalThis.KDLabPower;
 if(!['laptop','battery'].includes(mode)||globalThis.KDPlayPower||typeof PIXIapp==='undefined'||
    (!native&&globalThis.PIXI?.VERSION!=='7.2.1'))return;
 const app=PIXIapp,shared=PIXI.Ticker.shared,screen=app.ticker;
 function scale(){
  KDModelResolutionListIndex=KDResolutionListIndex=1;
  KDModelResolution=KDResolution=resolution=1;
  PIXI.settings.FILTER_RESOLUTION=1;
  if(app.renderer.resolution!==1||app.view.width!==PIXIWidth){
   app.renderer.resolution=1;
   app.renderer.resize(PIXIWidth,PIXIHeight);
  }
 }
 scale();
 if(document.readyState!=='complete')addEventListener('load',scale,{once:true});
 // Only built-in lower-resolution atlases. Do not rewrite mod URLs.
 const original=KDGetModelAtlasURL,folders=new Set(Object.keys(KDModelAtlases));
 KDGetModelAtlasURL=function(folder,mobile){
  return original.call(this,folder,mobile===undefined&&folders.has(folder)?true:mobile);
 };
 if(shared===screen)return;
 const battery=mode==='battery';
 const state=globalThis.KDPlayPower={mode,active:battery?30:60,idle:battery?15:30,limit:0,wakes:0};
 function limiter(ticker){
  let normal=ticker.maxFPS,last=normal;
  return requested=>{
   // Preserve any lower rate selected by another mod. Also remember
   // changes made while the power preset was active.
   const current=ticker.maxFPS;
   if(Math.abs(current-last)>.01)normal=current;
   let rate=requested&&(!normal||requested<normal)?requested:normal;
   if(rate&&rate<ticker.minFPS)rate=normal;
   if(Math.abs(current-rate)>.01)ticker.maxFPS=rate;
   last=ticker.maxFPS;
  };
 }
 const display=limiter(screen),update=limiter(shared);
 let until=0,lastTurn,lastScreen,lastState,rest=false;
 function apply(idle){
  const rate=document.hidden?10:!document.hasFocus()?15:idle?state.idle:state.active;
  state.limit=rate;
  display(rate);
  // Keep startup, loading and out-of-game processing at the original rate.
  // During gameplay an uncapped update would build frames the screen skips.
  update(KinkyDungeonState==='Game'?rate:0);
 }
 function wake(){
  until=performance.now()+1300;
  if(rest){
   rest=false;
   apply(false);
   if(native)shared.last=screen.last=undefined;
  }
 }
 for(const event of ['keydown','keyup','pointerdown','pointerup','pointermove','wheel','touchstart','focus','visibilitychange'])
  addEventListener(event,wake,{capture:true,passive:true});
 wake();
 shared.add(()=>{
  if(lastTurn!==KinkyDungeonCurrentTick||lastScreen!==KinkyDungeonDrawState||lastState!==KinkyDungeonState){
   lastTurn=KinkyDungeonCurrentTick;lastScreen=KinkyDungeonDrawState;lastState=KinkyDungeonState;
   state.wakes++;wake();
  }
  rest=performance.now()>=until;
  apply(rest);
 });
})();
