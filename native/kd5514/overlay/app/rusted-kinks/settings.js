// SPDX-License-Identifier: MPL-2.0
// Graphics preferences apply at launch. The turn area can change between turns.
(()=>{
 'use strict';
 const api=window.rustedGraphics;
 const active={...api.running},settings={...api.requested};
 const tab='RustedKinksGraphics';
 const turnHelp="Only update game inside your view, helps with each turn's delay. Maybe break some mods in the process.".split('. ');
 let turnsApplied=false;
 let lightingApplied=false;
 const vulkan=!api.windows&&api.nativeBackend==='vulkan';
 const renderers=vulkan?{pixi:'PixiJS',native:'Native Vulkan'}:
  {pixi:'PixiJS / DX11',native:'Native DX11',on12:'PixiJS / 11 on 12',dx12:'Native DX12',vulkan:'Native Vulkan'};
 const profiles={desktop:'Desktop',laptop:'Laptop',battery:'Battery saver'};
 const rates={laptop:[60,30],battery:[30,10]};
 let saving=false,failed=false;
 const native=v=>['native','dx12','vulkan'].includes(v);
 const enabled=()=>native(settings.renderer);
 const dx11=()=>!vulkan&&settings.renderer==='native';
 const battery=()=>settings.profile==='battery';
 const caps=api.info;
 const actual=caps?.grid>1?'ss'+caps.grid:(caps?.samples||1);
 // A saved setting from a different GPU or the old hybrid mode can exceed
 // this device's limit. Cycle from the mode that actually initialized.
 const limited=active.profile!=='battery'&&caps?.maxSide&&actual!==active.samples;
 if(limited)settings.samples=active.samples=actual;
 // Compare to the saved choices at launch. Battery saver temporarily
 // disables AA, which by itself should never prompt for another restart.
 const initial={...settings,renderer:active.renderer};
 const pending=()=>Object.keys(settings).some(k=>settings[k]!==initial[k]);
 const grid=v=>typeof v==='string'?Number(v.slice(2)):1;
 const label=v=>grid(v)>1?grid(v)**2+'x SSAA':v>1?v+'x MSAA':'Off';
 const width=profile=>profile==='desktop'?4000:2000;
 const bytes=(v,profile)=>width(profile)**2*2*(grid(v)>1?grid(v)**2:v);
 function modes(profile){
  const list=[1];
  if(!caps?.maxSide)return list;
  for(const n of [2,4,8,16,32,64])
   if((caps.msaaMask&n)&&bytes(n,profile)<=caps.aaBytes)list.push(n);
  if(settings.renderer==='dx12')return list;
  for(let n=2;n<=32&&n*width(profile)<=caps.maxSide&&bytes('ss'+n,profile)<=caps.aaBytes;n++)
   list.push('ss'+n);
  return list;
 }
 const msaa=()=>enabled()&&!battery()&&grid(settings.samples)===1&&settings.samples>1;
 const current=()=>renderers[active.renderer]+' / '+profiles[active.profile]+
  (caps?' / '+(actual===1?'AA off':label(actual)):'');
 function status(){
  if(failed)return 'Could not save. Try again.';
  if(saving)return 'Saving settings...';
  if(native(api.requested.renderer)&&active.renderer==='pixi'&&enabled())
   return renderers[api.requested.renderer]+' unavailable. Using PixiJS.';
  if(pending())return 'Saved. Restart KD to apply.';
  if(turnsApplied)return 'Saved. Applies on your next turn.';
  if(lightingApplied)return 'Lighting updated.';
  if(native(active.renderer)&&active.bc7&&!caps?.bc7)return 'BC7 unavailable on this device';
  if(caps&&(limited||
     dx11()&&msaa()&&active.portraits&&!caps.portraitAA))return 'AA limited by device';
  return 'Restart KD after changes';
 }
 function button(key,label,options,format,blocked=()=>false){
  return {type:'button',refvar:'RK5514_'+key,
   get name(){return label+'  '+format(settings[key])},
   block:()=>saving||blocked(),
   click:()=>{
    if(saving||blocked())return true;
    const list=typeof options==='function'?options():options;
    const next={...settings,[key]:list[(list.indexOf(settings[key])+1)%list.length]};
    if(key==='profile'&&next.profile!=='battery'&&caps?.maxSide&&!modes(next.profile).includes(next.samples)){
     const legal=modes(next.profile).filter(v=>grid(next.samples)>1?
      grid(v)<=grid(next.samples)&&typeof v==='string':typeof v==='number'&&v<=next.samples);
     next.samples=legal[legal.length-1]||1;
    }
    saving=true;failed=false;
    api.save(next).then(saved=>{
     Object.assign(settings,saved);
     turnsApplied=false;
     lightingApplied=false;
     if(key==='shadows'&&window.RKShadows?.setMode(saved.shadows)===saved.shadows){
      initial.shadows=saved.shadows;
      lightingApplied=true;
     }
     if(key==='aggressiveTurns'&&typeof window.RKTurnView?.setEnabled==='function'){
      const value=saved.aggressiveTurns;
      if(window.RKTurnView.setEnabled(value)===value){
       initial.aggressiveTurns=value;
       turnsApplied=true;
      }
     }
    },()=>{failed=true}).finally(()=>{saving=false});
    return true;
   }};
 }
 const graphics=[
  button('renderer','Renderer',Object.keys(renderers),v=>renderers[v])
 ];
 graphics.push(button('samples','Anti-aliasing',()=>modes(settings.profile),
  v=>battery()?'Off':settings.renderer==='dx12'&&grid(v)>1?'Off (MSAA only)':enabled()?label(v):'Native only',()=>battery()||!enabled()||!caps?.maxSide||(native(active.renderer)&&active.renderer!==settings.renderer)));
 if(!vulkan)graphics.push(button('portraits','Portrait AA',[true,false],
  v=>!dx11()?'DX11 only':battery()?'Off':grid(settings.samples)>1?'Included':msaa()?(v?'On':'Off'):'Needs MSAA',()=>!dx11()||!msaa()));
 const unsupported=()=>settings.renderer===active.renderer&&native(active.renderer)&&!caps?.bc7Supported;
 graphics.push(button('bc7','BC7 textures',[false,true],
  v=>!enabled()?'Native only':v?'On':unsupported()?'Unavailable':'Off',
  ()=>!enabled()||(!settings.bc7&&unsupported())));
 const lighting={off:'Off',ray:'Ray traced',path:'Path traced'};
 graphics.push(button('shadows','2D lighting',Object.keys(lighting),v=>lighting[v]));
 const performanceRows=[
  button('profile','Profile',Object.keys(profiles),v=>profiles[v]),
  button('turns','Turn optimizations',[true,false],v=>v?'On':'Off'),
  button('aggressiveTurns','Aggresive turn optimization',[false,true],v=>v?'On':'Off')
 ];
 if(!vulkan)performanceRows.push(button('leanUI','Low memory UI',[true,false],
  v=>enabled()?(v?'On':'Off'):'Native only',()=>!enabled()));
 if(!vulkan)performanceRows.push(
  button('fps','Frame limit',[60,90,120,144,0],v=>rates[settings.profile]?rates[settings.profile][0]+' FPS':
   !enabled()?'Native only':v?v+' FPS':'Display',()=>!enabled()||settings.profile!=='desktop'),
  button('idleFrames','Idle menus',[false,true,'deep'],v=>!enabled()?'Native only':v==='deep'?'Deep':v?'On':'Off',()=>!enabled()),
  {type:'button',refvar:'RK5514_meter',
   get name(){return 'Frame meter  '+(window.KDNative?.meter?.visible?'On':'Off')},
   block:()=>!window.KDNative?.meter,click:()=>window.KDNative?.meter?.toggle()??true});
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
    textureMode:native(active.renderer)?'Applies only to PixiJS':'Mobile uses smaller textures',
    adaptiveFramePacing:native(active.renderer)?'For '+renderers[active.renderer]+', use Performance':'Limits redraws while idle',
    modCompatibility:'Review how each mod loads'
   };
   rows.forEach((row,i)=>{if(i<8&&Object.hasOwn(tips,row.refvar)&&!rows[i+8])help(i,tips[row.refvar])});
   if(rows.length<=6)DrawTextFitKD('Press Return to apply KD Hybrid settings',1425,782,900,KDBaseWhite,undefined,27);
   return;
  }
  if(selected==='Graphics'){
   help(0,!enabled()?'Uses PixiJS for mod compatibility':vulkan?'Requires X11 or XWayland':settings.renderer==='dx12'?'Direct3D 12 (experimental)':settings.renderer==='vulkan'?'Vulkan (experimental)':'Uses DirectX 11');
   const aa=battery()||settings.renderer==='dx12'&&grid(settings.samples)>1?1:settings.samples,n=grid(aa);
   help(1,battery()?'Battery saver turns off AA':!enabled()?'Switch to native for AA':!caps?.maxSide||active.renderer!==settings.renderer?'Restart to detect GPU limits':
    n>1?n+' x '+n+' grid, '+width(settings.profile)*n+' x '+width(settings.profile)*n/2:
    settings.renderer==='dx12'?'MSAA only on Native DX12':'Cycles through MSAA then SSAA');
   if(!vulkan)help(2,!dx11()?'Available with Native DX11':battery()?'Your AA choices stay saved':n>1?'SSAA covers the whole scene':'Smooths character layers');
   const row=vulkan?2:3;
   help(row-.3,'with this setting you may have');
   help(row+.08,'improved vram usage but in exchange,');
   help(row+.46,'image will be noisy');
   help(row+1,settings.shadows==='path'?'Shadows and one diffuse bounce':
    settings.shadows==='ray'?'Cached shadows from visible lights':'Use original dungeon lighting');
   help(5,'Performance > Profile for Battery saver');
   if(enabled()&&aa!==1)
    help(6,'AA buffer ~'+Math.round(bytes(aa,settings.profile)/1048576)+' MiB');
  }else{
   help(0,battery()?'2000 x 1000 canvas with AA off':settings.profile==='desktop'?
    (enabled()?'4000 x 2000 game canvas':'Uses your game resolution'):'2000 x 1000 game canvas');
   help(1,'Reduces work between turns');
   DrawTextFitKD(turnHelp[0]+'.',1620,366,650,KDBaseWhite,undefined,23);
   DrawTextFitKD(turnHelp[1],1620,398,650,accent,undefined,23);
   if(!vulkan)help(3,enabled()?(settings.leanUI?'CPU draws Chromium overlays':'Default Chromium rendering'):'Available with native graphics');
   const rate=rates[settings.profile];
   if(!vulkan){
    help(4,battery()?'10 FPS when idle or in background':rate?'Up to 30 idle, 10-15 in background':
     'Display uses your screen refresh rate');
    help(5,settings.idleFrames==='deep'?'Still menus slow game and mod updates to 5 Hz':'Reduces work in inventory and pause');
    help(6,window.KDNative?.meter?'F9 toggles live DX11 stats':'Start in Native DX11 to use F9');
   }else if(rate){
    const row=3;
    DrawTextFitKD('Frame limits',1085,222+80*row,370,KDBaseWhite,undefined,27);
    help(row,'Up to '+rate[0]+' FPS in play, '+rate[1]+' when idle');
    DrawTextFitKD('Background limits',1085,302+80*row,370,KDBaseWhite,undefined,27);
    help(row+1,battery()?'Up to 10 FPS in background':'15 FPS unfocused, 10 when hidden');
   }else help(3,'Laptop and Battery saver limit idle FPS');
  }
  // Seven performance rows use the first column through y=734 on Windows.
  const compact=selected==='Performance'&&performanceRows.length===7;
  DrawTextFitKD('Running  '+current(),1140,compact?763:702,500,KDBaseWhite,undefined,26);
  DrawTextFitKD(status(),1140,compact?800:782,500,KDBaseWhite,undefined,27);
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
