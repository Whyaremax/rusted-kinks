// SPDX-License-Identifier: MPL-2.0
// The shell reads this preference before creating a renderer. Changes apply on the next launch.
(()=>{
 'use strict';
 const api=window.rustedGraphics;
 const active=api.running,settings={...api.requested};
 const tab='RustedKinksGraphics';
 const renderers={pixi:'PixiJS / DX11',native:'Native DX11',on12:'PixiJS / 11 on 12'};
 const profiles={desktop:'Desktop',laptop:'Laptop',battery:'Battery'};
 let saving=false,failed=false;
 const enabled=()=>settings.renderer==='native';
 const pending=()=>Object.keys(settings).some(k=>settings[k]!==active[k]);
 const current=()=>renderers[active.renderer]+' / '+profiles[active.profile]+(api.info?' / '+(api.info.samples>1?api.info.samples+'x':'AA off'):'');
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
 const status=(key,show)=>({type:'button',refvar:'RK5514_'+key,get name(){return show()},block:()=>true,click:()=>true});
 const rows=[
  button('renderer','Renderer',Object.keys(renderers),v=>renderers[v]),
  button('profile','Profile',Object.keys(profiles),v=>profiles[v]),
  button('samples','MSAA',[1,2,4],v=>enabled()?(v===1?'Off':v+'x'):'Native DX11 only',()=>!enabled()),
  button('portraits','Portrait AA',[true,false],v=>enabled()&&settings.samples>1?(v?'On':'Off'):'Needs MSAA',()=>!enabled()||settings.samples===1),
  button('turns','Turn optimizations',[true,false],v=>v?'On':'Off'),
  status('running',()=>current()),
  status('save',()=>failed?'Could not save. Try again.':saving?'Saving...':
   settings.renderer==='native'&&api.requested.renderer==='native'&&active.renderer==='pixi'?'DX11 unavailable. Using PixiJS.':pending()?'Saved. Restart KD to apply.':
   api.info&&(api.info.samples!==active.samples||active.samples>1&&active.portraits&&!api.info.portraitAA)?'AA limited by device':'Changes apply after restart'),
  status('recovery',()=>'F8 resets graphics')
 ];
 KDModConfigs[tab]=rows;
 function labels(){
  addTextKey('KDModButton'+tab,'Rusted Kinks');
  if(!HasText('KDModConfigsButton'))addTextKey('KDModConfigsButton','Mod Configuration');
 }
 addEventListener('load',labels,{once:true});
 const draw=KDDrawModConfigs;
 KDDrawModConfigs=function(...args){
  if(!HasText('KDModButton'+tab))labels();
  return draw.apply(this,args);
 };
})();
