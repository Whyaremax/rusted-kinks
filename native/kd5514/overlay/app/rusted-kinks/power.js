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
 const battery=mode==='battery';
 if(shared===screen&&!battery)return;
 const state=globalThis.KDPlayPower={mode,active:battery?30:60,idle:battery?10:30,limit:0,wakes:0};
 // These KD screens run DrawProcess on the shared ticker even with the
 // character and cursor stationary. Leave unknown mod screens alone.
 const menus=new Set(['Menu','Toggles','ModConfig','Mods','LoadSlots','Wardrobe',
  'LoadOutfit','Name','Stats','Diff','Challenge','CConsent','Save','Load']);
 function limiter(ticker){
  let normal=ticker.maxFPS,last=normal;
  return requested=>{
   // Preserve any lower rate selected by another mod. Also remember
   // changes made while the power preset was active.
   const current=ticker.maxFPS;
   if(Math.abs(current-last)>.01)normal=current;
   if(battery&&requested&&ticker.minFPS>requested)requested=ticker.minFPS;
   let rate=requested&&(!normal||requested<normal)?requested:normal;
   if(rate&&rate<ticker.minFPS)rate=normal;
   if(Math.abs(current-rate)>.01)ticker.maxFPS=rate;
   last=ticker.maxFPS;
  };
 }
 const display=shared===screen?null:limiter(screen),update=limiter(shared);
 let until=0,lastTurn,lastScreen,lastState,rest=false;
 function apply(idle){
  const rate=document.hidden?10:!document.hasFocus()?(battery?10:15):idle?state.idle:state.active;
  state.limit=rate;
  display?.(rate);
  // Never suspend either clock. Mods, auto-wait and animations still
  // receive regular updates. Uncap the shared ticker while KD loads.
  const menu=battery&&menus.has(KinkyDungeonState)&&typeof KDLoadingFinished!=='undefined'&&KDLoadingFinished;
  const loading=battery&&((typeof KDAwaitingModLoad!=='undefined'&&KDAwaitingModLoad)||
                          (typeof KDLoading!=='undefined'&&KDLoading));
  update(!loading&&(KinkyDungeonState==='Game'||menu)?rate:0);
 }
 function wake(event){
  until=performance.now()+1300;
  if(rest||event?.type==='focus'||event?.type==='blur'||event?.type==='visibilitychange'){
   if(native&&!battery&&rest)shared.last=screen.last=undefined;
   rest=false;
   apply(false);
   // A rate change already invalidates the native ticker's deadline.
   // Keep the true elapsed time when resuming a battery-paced animation.
   if(native&&battery)globalThis.KDNative?.wake?.();
  }
 }
 for(const event of ['keydown','keyup','input','pointerdown','pointerup','pointermove','pointercancel',
                     'wheel','touchstart','touchmove','touchend','touchcancel','blur','focus','visibilitychange'])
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
