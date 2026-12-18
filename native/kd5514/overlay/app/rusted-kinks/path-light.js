// SPDX-License-Identifier: MIT
// One diffuse wall bounce for the cached 2D light field. All coordinates are
// in tiles. The caller supplies the entire light footprint, independent of the
// visible rectangle, and applies the source colour and visibility afterwards.
(()=>{
 'use strict';
 if(globalThis.RKPathLight)return;

 // Equal angles around the emitter, then equal intervals of sin(theta)
 // around the wall normal for cosine-weighted scattering in two dimensions.
 // Fixed sample centres keep the same paths across rebuilds and camera pans.
 const rays=128,samples=8,albedo=.22;
 const u=new Float64Array(rays),v=new Float64Array(rays);
 const tangent=new Float64Array(samples),normal=new Float64Array(samples);
 for(let i=0;i<rays;i++){
  const a=2*Math.PI*(i+.5)/rays;
  u[i]=Math.cos(a);v[i]=Math.sin(a);
 }
 for(let i=0;i<samples;i++){
  const s=2*(i+.5)/samples-1;
  tangent[i]=s;normal[i]=Math.sqrt(1-s*s);
 }
 function bounce({size,originX,originY,lightX,lightY,radius,blocked,direct,offsetY=0}){
  const out=new Float32Array(size*size);
  // The input places integer coordinates at tile centres. Grid traversal
  // instead uses integers for the boundaries between adjacent cells.
  const x0=lightX-originX+.5,y0=lightY-originY+.5+offsetY;
  if(!(radius>0&&Number.isFinite(radius)&&x0>=0&&y0>=0&&x0<size&&y0<size))return out;

  // Walk exact cell crossings. Only the source can launch reflected paths.
  // Starting the second leg in the last free cell keeps the ray on the lit
  // side of the wall without nudging through a neighbouring corner.
  function trace(x,y,ox,oy,dx,dy,limit,power){
   const sx=dx>0?1:-1,sy=dy>0?1:-1;
   const dtX=1/Math.abs(dx),dtY=1/Math.abs(dy);
   let tx=(dx>0?x+1-ox:ox-x)*dtX,ty=(dy>0?y+1-oy:oy-y)*dtY;
   let start=0;
   for(;;){
    const cell=y*size+x;
    const end=Math.min(tx,ty,limit);
    if(power>0){
     // Integrate the linear remaining falloff over this segment. A ray
     // grazing a corner contributes less than one crossing a whole tile.
     out[cell]+=power*(end-start)*(1-(start+end)*.5/limit);
    }
    // A corner has no single reflecting face. Never cross a diagonal seam.
    if(end>=limit||Math.abs(tx-ty)<1e-9)return;
    const vertical=tx<ty;
    const nx=vertical?x+sx:x,ny=vertical?y:y+sy;
    if(nx<0||ny<0||nx>=size||ny>=size)return;
    if(blocked[ny*size+nx]){
     if(power>0||!(direct[cell]>0)||end<=0)return;
     const hx=vertical?x+(sx>0?1:0):ox+dx*end;
     const hy=vertical?oy+dy*end:y+(sy>0?1:0);
     // Direct already includes the radial attenuation. Equal-angle primary
     // samples cover a wall length proportional to distance / cos(incidence).
     // The incident cosine cancels that denominator.
     const flux=2*albedo*end*Math.min(1,direct[cell])/(rays*samples);
     for(let k=0;k<samples;k++){
      const rx=vertical?-sx*normal[k]:tangent[k];
      const ry=vertical?tangent[k]:-sy*normal[k];
      trace(x,y,hx,hy,rx,ry,limit-end,flux);
     }
     return;
    }
    if(vertical)tx+=dtX;else ty+=dtY;
    x=nx;y=ny;start=end;
   }
  }
  for(let i=0;i<rays;i++)trace(Math.floor(x0),Math.floor(y0),x0,y0,u[i],v[i],radius,0);
  // A partial ray segment may touch a tile whose centre is out of range.
  for(let i=0;i<out.length;i++)if(out[i]){
   const dx=i%size+.5-x0,dy=Math.floor(i/size)+.5-y0;
   out[i]=blocked[i]||dx*dx+dy*dy>=radius*radius?0:Math.min(.24,out[i]);
  }
  return out;
 }
 globalThis.RKPathLight={bounce};
})();
