// SPDX-License-Identifier: MPL-2.0
// KD 5.5.14 starts the idle timer at checkout, and misses first returns.
// Leave allocation, model teardown and deferred GPU destruction to KD.
(()=>{
 'use strict';
 if(globalThis.RKTexturePoolStats ||
    (globalThis.KDHybridBootstrapConfig && globalThis.KDHybridBootstrapConfig.upstreamVersion!=='5.5.14'))return;
 function fingerprint(fn){
  if(typeof fn!=='function')return 0;
  const s=Function.prototype.toString.call(fn).replace(/\r/g,'');
  let h=2166136261;
  for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);
  return h>>>0;
 }
 const {KDGetRenderTexture:get,KDClearContainer:clear,KDTickRTCache:tick,KDDoGraphicsSanitize:sanitize}=globalThis;
 // KDPlayClear restores the original submesh targets before calling KD.
 if(fingerprint(get)!==1903277287 || ![2424522057,732115519].includes(fingerprint(clear)) ||
    fingerprint(tick)!==377424607 || fingerprint(sanitize)!==193447017 ||
    typeof KDRTAvailable==='undefined' || !(KDRTAvailable instanceof Map) ||
    typeof KDRTLookupTime==='undefined' || !(KDRTLookupTime instanceof Map) ||
    typeof KDRTActive==='undefined' || !(KDRTActive instanceof Map) ||
    typeof KDRenderTexToDestroy==='undefined' || !Array.isArray(KDRenderTexToDestroy) ||
    typeof KDCULLTIMELONG!=='number' || typeof CommonTime!=='function')return;

 let returned=0,reused=0,expired=0,invalid=0;
 const dead=rt=>rt.destroyed||rt.baseTexture?.destroyed;
 globalThis.RKTexturePoolStats=()=>({returned,reused,expired,invalid,deadlines:KDRTLookupTime.size});

 KDClearContainer=function RKClearContainer(container){
  // KD clears these references as it returns each target to the pool.
  const targets=[container.RenderTexture];
  for(const sub of container.Submeshes.values())targets.push(sub.rt);
  const result=clear.apply(this,arguments);
  const deadline=CommonTime()+KDCULLTIMELONG;
  for(const rt of targets){
   if(!rt||dead(rt))continue;
   KDRTLookupTime.set(rt,deadline);
   returned++;
  }
  return result;
 };

 KDGetRenderTexture=function RKGetRenderTexture(w,h,res){
  // A checked-out target may go to a filter cache and never come back.
  // Drop KD's strong timer reference even when it goes to another owner.
  for(;;){
   const rt=get.apply(this,arguments);
   if(!KDRTLookupTime.delete(rt))return rt; // fresh allocation
   if(!dead(rt)){reused++;return rt}
   invalid++;
  }
 };

 KDTickRTCache=function RKTickRTCache(){
  if(!KDRTAvailable.size)return;
  const now=CommonTime();
  let active;
  for(const [key,list] of KDRTAvailable){
   // Compact once per bucket, retaining KD's FIFO order.
   let keep=0;
   for(const rt of list){
    if(dead(rt)){KDRTLookupTime.delete(rt);invalid++;continue}
    const deadline=KDRTLookupTime.get(rt);
    if(deadline===undefined)KDRTLookupTime.set(rt,now+KDCULLTIMELONG);
    else if(deadline<now){
     KDRTLookupTime.delete(rt);
     active??=new Set(KDRTActive.values());
     if(!active.has(rt)){KDRenderTexToDestroy.push(rt);expired++}
     continue;
    }
    list[keep++]=rt;
   }
   list.length=keep;
   if(!keep)KDRTAvailable.delete(key);
  }
 };
})();
