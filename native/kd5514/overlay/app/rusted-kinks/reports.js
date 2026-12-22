// SPDX-License-Identifier: MIT
// Add local context before KD displays or copies either kind of report.
(()=>{
 'use strict';
 const g=globalThis, turns=g.KD5514Turns, graphics=g.rustedGraphics, running=graphics?.running;
 const marker='Game tainted by Rusted Kink';
 const watched=new Map(), changes=new Map();
 const watch=(name,read)=>{
  try{const value=read();if(value!=null)watched.set(name,{read,value})}catch{}
 };
 for(const name of turns?.installed||[])watch(name,()=>g[name]);
 for(const name of ['DrawCharacterModels','RenderMCSubmeshes','KDClearContainer',
    'KDPurgeFilterSprites','KDCullRTList','UpdateModels','KDGetRenderTexture','KDTickRTCache','KDCullPreloadedAssets']){
  if(/^(RK|KDPlay)/.test(g[name]?.name||''))watch(name,()=>g[name]);
 }
 if(['native','dx12','vulkan'].includes(running?.renderer)){
  watch('PIXI',()=>g.PIXI);
  for(const name of ['Application','Sprite','Texture','Container'])
   watch('PIXI.'+name,()=>g.PIXI?.[name]);
 }
 function sample(label){
  for(const [name,hook] of watched){
   try{
    const next=hook.read();
    if(next===hook.value)continue;
    hook.value=next;
    if(!changes.has(label)&&changes.size>=24)label='other';
    if(!changes.has(label))changes.set(label,new Set());
    changes.get(label).add(name);
   }catch{}
  }
 }
 function annotate(report){
  if(typeof report!=='string')return report;
  sample('unknown');
  const renderer=running?.renderer==='dx12'?'native DX12':['native','vulkan'].includes(running?.renderer)&&graphics.nativeBackend==='vulkan'?'native Vulkan':running?.renderer;
  const lines=[marker,'Rusted Kinks 0.1.7.3 | '+(renderer||'unknown')+' | '+(running?.profile||'unknown')+
   ' | WASM queue '+(turns?.wasm?'on':'off')];
  for(const [label,names] of changes)
   lines.push('Rusted Kink tainted by '+label+' (changed hooks: '+[...names].join(', ')+')');
  const at=report.indexOf('\n')+1;
  return report.slice(0,at)+lines.join('\n')+'\n'+report.slice(at);
 }
 for(const key of ['KinkyDungeonGenerateErrorReport','KinkyDungeonGenerateLoadErrorReport']){
  const original=g[key];
  if(typeof original!=='function'||original.rkReport)continue;
  const wrap=function(...args){
   const report=original.apply(this,args);
   try{return annotate(report)}catch{return report}
  };
  Object.defineProperty(wrap,'rkReport',{value:true});
  g[key]=wrap;
  watch(key,()=>g[key]);
 }
 // KD 5.5.14 loads .js/.ks with a FileReader callback. Observe only the
 // synchronous portion of that callback. Never inspect or retain mod text.
 if(!g.FileReader||!watched.size)return;
 const proto=g.FileReader.prototype, read=proto.readAsText;
 if(read.rkReport)return;
 function readText(file,...rest){
  try{
   const handler=this.onload;
   if(typeof handler==='function'&&/\.(js|ks)$/i.test(file?.name)&&
      Function.prototype.toString.call(handler).includes('await eval(res)')){
    const mod=localStorage.getItem('KDLastModLoaded');
    if(mod){
     const label=mod.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f`\u2028\u2029]/g,' ').slice(0,100)||'unknown';
     this.onload=function(...args){
      this.onload=handler;
      sample('unknown');
      try{return handler.apply(this,args)}finally{sample(label)}
     };
    }
   }
  }catch{}
  return read.call(this,file,...rest);
 }
 Object.defineProperty(readText,'rkReport',{value:true});
 proto.readAsText=readText;
})();
