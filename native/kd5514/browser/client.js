// SPDX-License-Identifier: MPL-2.0
// Rusted Kinks for KD 5.5.14. KD awaits the last expression of a .ks file.
// Always settle it, even if a host disables dynamic compilation or storage.
(async()=>{
 'use strict';
 const g=globalThis;
 if(g.RKBrowser||g.rustedGraphics||g.KDNative||g.RKTurnView||g.RKShadows)return;
 const local=document.currentScript?.dataset?.rkLocal==='5.5.14';
 let version=local?'5.5.14':typeof TextGet==='function'?TextGet('KDVersionStr'):'unknown';
 // Auto Load Mods can start while the game's original CSV is in flight.
 for(let i=0;i<60&&(version==='[NotFound] KDVersionStr'||version==='KDVersionStr');i++){
  await new Promise(resolve=>setTimeout(resolve,50));
  if(g.RKBrowser)return;
  version=TextGet('KDVersionStr');
 }
 if(!/^5\.5\.14(?:-|$)/.test(version)||g.PIXI?.VERSION!=='7.2.1'||
    typeof PIXIapp==='undefined'||typeof KDModConfigs==='undefined'){
  console.warn('[Rusted Kinks] Expected KD 5.5.14 and Pixi 7.2.1. No changes applied.',version);
  return;
 }
 const tab='RustedKinksBrowser';
 const choices={profile:['Desktop','Laptop','Battery'],turns:[true,false],
  aggressiveTurns:[false,true],shadows:['ray','path','off']};
 const settings={},errors=[],installed=[],skipped=[];
 const api=g.RKBrowser={version,local,ready:false,installed,skipped,errors};
 function warn(name,error){
  errors.push(name+': '+String(error));
  console.warn('[Rusted Kinks]',name,error);
 }
 function use(name,fn){try{return fn()}catch(e){warn(name,e)}}
 // Browser KD reads KDModSettings *after* it runs the selected mods.
 // Take a snapshot only. KD owns storage and persists changes on Return.
 const prefs=use('preferences',()=>JSON.parse(localStorage.getItem('KDModSettings'))?.[tab])||{};
 for(const [key,list] of Object.entries(choices))settings[key]=list.includes(prefs[key])?prefs[key]:list[0];
 const active={...settings};
 api.running=active;
 function turnRules(){
  /* TURN RULES */
 }
 function frameRules(){
  /* FRAME RULES */
  return changes;
 }
 // Only compile exact known KD functions. Never copy a mod's closure into
 // global scope. After digesting, check identity again before replacing it.
 async function prepare([name,hash,edit]){
  const original=g[name];
  if(typeof original!=='function'||!g.crypto?.subtle)return null;
  const source=Function.prototype.toString.call(original).replace(/\r/g,'');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source));
  const actual=Array.from(new Uint8Array(bytes,0,8),b=>b.toString(16).padStart(2,'0')).join('');
  if(actual!==hash)return null;
  const text=edit(source);
  if(text===source)return null;
  // Some edits (DrawCharacter) include private helpers after the function.
  const next=Function('"use strict";\n'+text+'\nreturn '+name+';')();
  return {name,original,next};
 }
 async function install(){
  const turns=turnRules().changes,frames=frameRules();
  const lighting=frames.filter(([name])=>name==='KDUpdateVision'||name==='KinkyDungeonDrawEnemies');
  const rules=[...turns,...frames];
  const prepared=await Promise.all(rules.map(rule=>prepare(rule).catch(e=>{warn(rule[0],e);return null})));
  const pending=new Map(prepared.filter(Boolean).map(row=>[row.name,row]));
  function apply(group){
   const names=group.map(([name])=>name);
   const done=[];
   if(names.every(name=>pending.has(name)&&g[name]===pending.get(name).original&&
     Object.getOwnPropertyDescriptor(g,name)?.writable)){
    try{
     for(const name of names){g[name]=pending.get(name).next;done.push(name)}
     installed.push(...names);
     return true;
    }catch(e){
     for(const name of done)g[name]=pending.get(name).original;
     warn('install',e);
    }
   }
   skipped.push(...names);
   return false;
  }
  // Keep the view and light pass all-or-nothing. A partial turn filter
  // could freeze enemy AI while their bullets keep moving.
  api.view=apply(turns);
  api.lighting=apply(lighting);
  for(const rule of frames)if(!lighting.includes(rule))apply([rule]);
 }
 await install();
 if(api.view){
  use('turn area',()=>{
   /* TURN VIEW */
  });
 }
 if(api.lighting){
  use('lighting',()=>{
   /* path-light */
   /* shadows */
  });
 }
 active.aggressiveTurns=g.RKTurnView?.setEnabled(settings.aggressiveTurns)??false;
 active.shadows=g.RKShadows?.setMode(settings.shadows)??'off';
 if(active.turns)use('turn optimizations',()=>{
  /* kd5514-turns */
 });
 use('power',()=>{
  const profile=settings.profile.toLowerCase();
  /* power */
 });
 use('portraits',()=>{
  /* KDPlay5514 */
 });
 use('models',()=>{
  /* models */
 });
 use('texture pool',()=>{
  /* texture-pool */
 });
 use('atlas lifetime',()=>{
  /* atlas-lifetime */
 });
 // The local launcher starts before KD knows which other ZIPs are selected.
 // Install compatibility aliases when KD has collected their metadata.
 use('mod compatibility',()=>{
  /* mod-compat */
  if(local){
   const load=KDModsLoadingHook;
   KDModsLoadingHook=async function(){
    const result=await load.apply(this,arguments);
    use('mod aliases',()=>g.RKModCompat?.install());
    return result;
   };
  }else g.RKModCompat?.install();
 });
 // On the local launcher there may be no other mods, so KDExecuteMods
 // would never load the settings owned by the standard configuration menu.
 if(local&&typeof KDLoadModSettings==='function'&&!Object.keys(KDModSettings).length)
  use('load settings',()=>KDLoadModSettings());
 const lighting={off:'Off',ray:'Ray traced',path:'Path traced'};
 function button(key,label,unavailable=false){
  const list=choices[key];
  return {type:'button',refvar:key,default:settings[key],
   get name(){
    const v=settings[key];
    return label+'  '+(unavailable?'Unavailable':typeof v==='boolean'?(v?'On':'Off'):lighting[v]||v);
   },
   block:()=>unavailable,
   click(){
    if(unavailable)return true;
    const next=list[(list.indexOf(settings[key])+1)%list.length];
    if(key==='shadows')active.shadows=g.RKShadows.setMode(next);
    if(key==='aggressiveTurns')active.aggressiveTurns=g.RKTurnView.setEnabled(next);
    settings[key]=next;
    (KDModSettings[tab]??={})[key]=next;
    return true;
   }};
 }
 const rows=KDModConfigs[tab]=[
  button('profile','Profile'),button('turns','Turn optimizations'),
  button('shadows','2D lighting',!g.RKShadows),
  button('aggressiveTurns','Aggresive turn optimization',!g.RKTurnView)
 ];
 const notes=[
  'Only update game inside your view,',
  "helps with each turn's delay.",
  'Maybe break some mods in the process.',
  'Return saves. Reload for profile or turn changes.'
 ];
 function labels(){
  addTextKey('KDModButton'+tab,'Rusted Kinks');
  notes.forEach((note,i)=>addTextKey('KDModButtonRKWebHint'+i,note));
 }
 notes.forEach((_,i)=>rows.push({type:'text',refvar:'RKWebHint'+i}));
 // KD can replace its dictionary at load or on a language switch.
 const draw=KDDrawModConfigs;
 KDDrawModConfigs=function(){
  if(!HasText('KDModButton'+tab))labels();
  return draw.apply(this,arguments);
 };
 if(!local)labels();
 api.ready=true;
 if(skipped.length)console.info('[Rusted Kinks] Unavailable or modified hooks',skipped);
})().catch(error=>{
 if(globalThis.RKBrowser)globalThis.RKBrowser.errors.push(String(error));
 console.warn('[Rusted Kinks] Browser setup stopped',error);
});
