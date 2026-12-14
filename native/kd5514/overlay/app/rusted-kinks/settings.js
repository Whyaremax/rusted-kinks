// SPDX-License-Identifier: MPL-2.0
// The shell reads this preference before creating a renderer. Changes apply on the next launch.
(()=>{
 'use strict';
 const api=window.rustedGraphics;
 const active=api.running,settings={...api.requested};
 const tab='RustedKinksGraphics';
 const vulkan=api.nativeBackend==='vulkan';
 const renderers=vulkan?{pixi:'PixiJS',native:'Native Vulkan'}:
  {pixi:'PixiJS / DX11',native:'Native DX11',on12:'PixiJS / 11 on 12'};
 const profiles={desktop:'Desktop',laptop:'Laptop',battery:'Battery'};
 let saving=false,failed=false;
 const enabled=()=>settings.renderer==='native';
 const pending=()=>Object.keys(settings).some(k=>settings[k]!==active[k]);
 const current=()=>renderers[active.renderer]+' / '+profiles[active.profile]+(!vulkan&&api.info?
  ' / '+(api.info.grid===2?'16x hybrid':api.info.samples>1?api.info.samples+'x':'AA off'):'');
 function status(){
  if(failed)return 'Could not save. Try again.';
  if(saving)return 'Saving settings...';
  if(api.requested.renderer==='native'&&active.renderer==='pixi'&&enabled())
   return (vulkan?'Vulkan':'DX11')+' unavailable. Using PixiJS.';
  if(pending())return 'Saved. Restart KD to apply.';
  if(!vulkan&&api.info&&((api.info.effectiveSamples??api.info.samples)!==active.samples||
     active.samples>1&&active.portraits&&!api.info.portraitAA))return 'AA limited by device';
  return 'Restart KD after changes';
 }
 function button(key,label,options,format,blocked=()=>false){
  return {type:'button',refvar:'RK5514_'+key,
   get name(){return label+'  '+format(settings[key])},
   block:()=>saving||blocked(),
   click:()=>{
    if(saving||blocked())return true;
    const next={...settings,[key]:options[(options.indexOf(settings[key])+1)%options.length]};
    saving=true;failed=false;
    api.save(next).then(saved=>Object.assign(settings,saved),()=>{failed=true}).finally(()=>{saving=false});
    return true;
   }};
 }
 const graphics=[
  button('renderer','Renderer',Object.keys(renderers),v=>renderers[v])
 ];
 if(!vulkan)graphics.push(
  button('samples','Anti-aliasing',[1,2,4,8,16],v=>enabled()?(v===1?'Off':v===16?'16x':v+'x MSAA'):'Native DX11 only',()=>!enabled()),
  button('portraits','Portrait AA',[true,false],v=>enabled()&&settings.samples>1?(v?'On':'Off'):'Needs MSAA',()=>!enabled()||settings.samples===1)
 );
 const performanceRows=[
  button('profile','Profile',Object.keys(profiles),v=>profiles[v]),
  button('turns','Turn optimizations',[true,false],v=>v?'On':'Off')
 ];
 KDModConfigs[tab]=graphics;
 let section='Graphics';
 const hybrid='KDHybrid',accent='#ffcb63';
 function openFolder(name){
  // KD's list and checkbox callbacks consult the selected key at click time.
  // Keep the real Hybrid key so its handlers and stored preferences still work.
  KDModPage=0;
  if(name===hybrid)KDModToggleTab=hybrid;
  else{section=name;KDModToggleTab=tab}
  return true;
 }
 function folders(selected,hasHybrid){
  const names=hasHybrid?[hybrid,'Graphics','Performance']:['Graphics','Performance'];
  const step=hasHybrid?355:532;
  names.forEach((name,i)=>{
   const x=900+i*step,w=step-15,on=selected===name,color=on?accent:KDBaseWhite;
   DrawButtonKDEx('RKFolder_'+name,()=>openFolder(name),true,x,112,w,58,
    name===hybrid?'KD Hybrid':name,color,'',undefined,false,false,undefined,28,false,
    {bordercolor:on?accent:undefined});
   // Use KD drawing primitives so folder icons work in both renderers and fonts.
   DrawBoxKD(x+20,129,13,4,color,true,on?1:.72,102);
   DrawBoxKD(x+20,133,29,19,color,true,on?1:.72,102);
   if(on)DrawBoxKD(x+3,165,w-6,3,accent,true,1,102);
  });
 }
 function help(row,text){
  if(text)DrawTextFitKD(text,1680,222+row*80,535,KDBaseWhite,undefined,27);
 }
 function notes(selected,rows){
  if(selected===hybrid){
   const tips={
    pathfindingMode:'How characters choose a route',
    textureMode:active.renderer==='native'?'Applies only to PixiJS':'Mobile uses smaller textures',
    adaptiveFramePacing:active.renderer==='native'?'For '+renderers.native+', use Performance':'Limits redraws while idle',
    modCompatibility:'Review how each mod loads'
   };
   rows.forEach((row,i)=>{if(i<8&&Object.hasOwn(tips,row.refvar)&&!rows[i+8])help(i,tips[row.refvar])});
   if(rows.length<=6)DrawTextFitKD('Press Return to apply KD Hybrid settings',1425,782,900,KDBaseWhite,undefined,27);
   return;
  }
  if(selected==='Graphics'){
   help(0,!enabled()?'Uses PixiJS for mod compatibility':vulkan?'Requires X11 or XWayland':'Enables MSAA settings');
   if(!vulkan){
    help(1,!enabled()?'Switch to Native DX11 for MSAA':settings.samples===16?
     '16x MSAA or 4x MSAA + 2x2 grid':'Smooths the edges of shapes');
    help(2,'Smooths character layers');
    if(enabled()&&settings.samples>1)
     help(6,'AA buffer ~'+Math.round((settings.profile==='desktop'?8:2)*4000000*settings.samples/1048576)+' MiB');
   }
  }else{
   help(0,settings.profile==='desktop'?(enabled()?'4000 x 2000 game canvas':'Uses your game resolution'):'2000 x 1000 game canvas');
   help(1,'Reduces work between turns');
   const rates={laptop:[60,30],battery:[30,15]}[settings.profile];
   if(rates){
    DrawTextFitKD('Frame limits',1085,382,370,KDBaseWhite,undefined,27);
    help(2,'Up to '+rates[0]+' FPS in play, '+rates[1]+' when idle');
    DrawTextFitKD('Background limits',1085,462,370,KDBaseWhite,undefined,27);
    help(3,'15 FPS unfocused, 10 when hidden');
   }else help(2,'Laptop and Battery limit idle FPS');
  }
  DrawTextFitKD('Running  '+current(),1140,702,500,KDBaseWhite,undefined,26);
  DrawTextFitKD(status(),1140,782,500,KDBaseWhite,undefined,27);
  help(7,'F8 resets graphics');
 }
 function labels(){
  addTextKey('KDModButton'+tab,'Rusted Kinks');
  if(!HasText('KDModConfigsButton'))addTextKey('KDModConfigsButton','Mod Configuration');
 }
 addEventListener('load',labels,{once:true});
 const draw=KDDrawModConfigs;
 KDDrawModConfigs=function(...args){
  if(!HasText('KDModButton'+tab))labels();
  const registry=KDModConfigs,hybridRows=registry[hybrid];
  const hasHybrid=Array.isArray(hybridRows)&&hybridRows.length>0;
  if(KDModToggleTab===hybrid&&!hasHybrid)openFolder('Graphics');
  const selected=KDModToggleTab===hybrid?hybrid:KDModToggleTab===tab?section:null;
  if(selected===hybrid&&TextGet('KDModButtonKDHybrid')==='KD Hybrid')
   addTextKey('KDModButtonKDHybrid','Rusted Kinks / KD Hybrid');
  // KD enumerates the same registry it reads controls from. Project a menu
  // for this draw only. The bridge can register late, reload or be removed.
  const view={...registry,[tab]:section==='Graphics'?graphics:performanceRows};
  if(hasHybrid)Object.defineProperty(view,hybrid,{enumerable:false});
  KDModListPage=Math.min(KDModListPage,Math.floor((Object.keys(view).length-1)/8));
  let result;
  try{KDModConfigs=view;result=draw.apply(this,args)}
  finally{KDModConfigs=registry}
  if(!selected)return result;
  folders(selected,hasHybrid);
  notes(selected,hybridRows);
  return result;
 };
})();
