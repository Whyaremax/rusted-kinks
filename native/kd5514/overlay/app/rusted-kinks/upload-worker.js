// SPDX-License-Identifier: MPL-2.0
// One immutable bitmap at a time. Transfer ownership in both directions.
'use strict';
self.onmessage=({data:{image,id}})=>{
 const {width:w,height:h}=image;
 try{
  const c=new OffscreenCanvas(w,h),g=c.getContext('2d',{willReadFrequently:true});
  g.drawImage(image,0,0);
  const packet=new Uint8Array(16+4*w*h);
  new Float32Array(packet.buffer,0,4).set([1,id,w,h]);
  packet.set(g.getImageData(0,0,w,h).data,16);
  c.width=c.height=0;
  self.postMessage(packet,[packet.buffer]);
 }catch{self.postMessage(null)}
 finally{image.close()}
};
