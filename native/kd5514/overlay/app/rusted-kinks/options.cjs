// SPDX-License-Identifier: MPL-2.0
'use strict';
const fs=require('node:fs'),path=require('node:path');
const choices={
 shadows:['off','ray','path'],
 renderer:['pixi','native','on12','dx12','vulkan'],profile:['desktop','laptop','battery'],samples:[1,2,4,8,16,32,64,...Array.from({length:31},(_,i)=>'ss'+(i+2))],
 portraits:[true,false],turns:[true,false],aggressiveTurns:[false,true],bc7:[false,true],leanUI:[true,false],
 fps:[60,90,120,144,0],idleFrames:[false,true,'deep']
};
const defaults={renderer:'pixi',profile:'desktop',samples:2,portraits:true,turns:true,aggressiveTurns:false,bc7:false,leanUI:true,fps:60,idleFrames:false,shadows:'ray'};
function validate(input){
 const out={};
 for(const [key,values] of Object.entries(choices)){
  if(key==='shadows'&&input?.shadows===undefined){out.shadows=input?.profile==='desktop'?'ray':'off';continue}
  if(['leanUI','bc7','fps','idleFrames','aggressiveTurns'].includes(key)&&input?.[key]===undefined){out[key]=defaults[key];continue}
  if(!values.includes(input?.[key]))throw Error('Invalid graphics option '+key);
  out[key]=input[key];
 }
 return out;
}
function isNative(renderer){
 return renderer==='native'||renderer==='dx12'||renderer==='vulkan';
}
// Apply overrides to the launch copy only. Keep the selected AA and
// portrait preferences for when the player switches profiles.
function effective(requested){
 const running=validate(requested);
 if(['dx12','vulkan'].includes(running.renderer))running.portraits=false;
 if(running.renderer==='dx12'&&typeof running.samples==='string')running.samples=1;
 if(running.profile==='battery'){
  running.samples=1;
  running.portraits=false;
 }
 return running;
}
function preferences(dir){
 const file=path.join(dir,'rusted-kinks.graphics.json');
 function read(){
  try{return validate(JSON.parse(fs.readFileSync(file,'utf8')))}
  catch{return {...defaults}}
 }
 function save(input){
  const value=validate(input);
  fs.mkdirSync(dir,{recursive:true});
  const temp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,JSON.stringify(value)+'\n');
  fs.renameSync(temp,file);
  return value;
 }
 return {read,save};
}
function page(html,options){
 const {renderer,profile,turns}=validate(options);
 const native=isNative(renderer);
 const main='<script src="./out/main.js"></script>';
 const pixi='<script src="Game/pixi.min.js"></script>';
 const filters='<script src="Scripts/lib/pixi-filters.js"></script>';
 if([main,pixi,filters].some(tag=>html.split(tag).length!==2))throw Error('Unsupported KD index');
 // Preserve unrelated integrations, replacing only this project's previous graphics/turn scripts.
 const base=html.replace(/<script src="\.\/(?:KD(?:Play|Regions)5514|kd5514-turns)\.js"[^>]*><\/script>/g,'');
 const tag=(name,attrs='')=>'<script src="./rusted-kinks/'+name+'.js"'+attrs+'></script>';
 return base.replace(pixi,native?tag('scene'):pixi).replace(filters,native?'':filters)
   .replace(main,(native?'':tag('KDRegions5514')) +tag('archives')+main+tag('mod-compat')+
    tag('power',' data-mode="'+profile+'"')+(native?tag('meter'):tag('KDPlay5514'))+
    tag('models')+tag('texture-pool')+tag('atlas-lifetime')+(turns?tag('kd5514-turns'):'')+
    tag('turn-view')+tag('path-light')+tag('shadows')+tag('reports')+tag('settings'));
}
module.exports={choices,defaults,validate,effective,preferences,page,isNative};
