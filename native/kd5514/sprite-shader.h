// SPDX-License-Identifier: MPL-2.0
R"(
struct I {float4 a:TEXCOORD0; float4 b:TEXCOORD1; float4 uv:TEXCOORD2;
 float4 tint:TEXCOORD3; float4 clipbox:TEXCOORD4; float4 effect:TEXCOORD5; float4 adjust:TEXCOORD6;};
struct V {float4 p:SV_POSITION; float2 uv:TEXCOORD0; nointerpolation float4 tint:TEXCOORD1; nointerpolation float4 clipbox:TEXCOORD2;
 nointerpolation float4 effect:TEXCOORD3; nointerpolation float4 adjust:TEXCOORD4; float2 pos:TEXCOORD5;nointerpolation float4 region:TEXCOORD6;};
V vs(I i,uint n:SV_VertexID){
 V v; float2 p=n==0?i.a.xy:n==1?i.a.zw:n==2?i.b.xy:i.b.zw;
 v.p=float4(p.x*2-1,1-p.y*2,0,1); v.pos=p;
 float2 uv=float2(n&1,n>>1);
 if(i.effect.w>0&&i.effect.w<4096)uv=float2(1-uv.y,uv.x);
 v.region=i.uv; v.uv=lerp(i.uv.xy,i.uv.zw,uv); v.tint=i.tint;v.clipbox=i.clipbox;v.effect=i.effect;v.adjust=i.adjust;
 // Interpolate the original sheet UV first. Interpolating cropped UVs
 // instead can change which texel wins a nearest-neighbor tie.
 if(i.effect.w>=4096){
  uint offset=(uint)i.effect.w-4;
  v.region.xy=float2(offset&4095,offset>>12)-2048;
 }
 return v;
}
Texture2D source[16]:register(t0), lights:register(t16), fog:register(t17);
SamplerState samp:register(s0), nearest:register(s1);
float4 tex(float2 uv,uint id){
 if(id==32)return 1;
 switch(id){case 0:return source[0].SampleLevel(samp,uv,0);case 16:return source[0].SampleLevel(nearest,uv,0);
case 1:return source[1].SampleLevel(samp,uv,0);case 17:return source[1].SampleLevel(nearest,uv,0);
case 2:return source[2].SampleLevel(samp,uv,0);case 18:return source[2].SampleLevel(nearest,uv,0);
case 3:return source[3].SampleLevel(samp,uv,0);case 19:return source[3].SampleLevel(nearest,uv,0);
case 4:return source[4].SampleLevel(samp,uv,0);case 20:return source[4].SampleLevel(nearest,uv,0);
case 5:return source[5].SampleLevel(samp,uv,0);case 21:return source[5].SampleLevel(nearest,uv,0);
case 6:return source[6].SampleLevel(samp,uv,0);case 22:return source[6].SampleLevel(nearest,uv,0);
case 7:return source[7].SampleLevel(samp,uv,0);case 23:return source[7].SampleLevel(nearest,uv,0);
case 8:return source[8].SampleLevel(samp,uv,0);case 24:return source[8].SampleLevel(nearest,uv,0);
case 9:return source[9].SampleLevel(samp,uv,0);case 25:return source[9].SampleLevel(nearest,uv,0);
case 10:return source[10].SampleLevel(samp,uv,0);case 26:return source[10].SampleLevel(nearest,uv,0);
case 11:return source[11].SampleLevel(samp,uv,0);case 27:return source[11].SampleLevel(nearest,uv,0);
case 12:return source[12].SampleLevel(samp,uv,0);case 28:return source[12].SampleLevel(nearest,uv,0);
case 13:return source[13].SampleLevel(samp,uv,0);case 29:return source[13].SampleLevel(nearest,uv,0);
case 14:return source[14].SampleLevel(samp,uv,0);case 30:return source[14].SampleLevel(nearest,uv,0);
case 15:return source[15].SampleLevel(samp,uv,0);case 31:return source[15].SampleLevel(nearest,uv,0);
 default:return 0;
 }
}
Texture2D maskTex[4]:register(t18);
struct Mask {float4 u;float4 v;float4 rect;float4 disp;};
cbuffer Layers:register(b0){Mask maps[4];}
// R8/RG8 use the same UNORM filtering as RGBA8. Reconstruct the original
// four channels before tinting, alpha multiplication or mask processing.
float4 unpackColor(float4 c,uint format){
 if(format==1)return c.rrrg;
 if(format==2)return c.rrra;
 if(format==3)return float4(0,0,0,c.r);
 return c;
}
float4 sampleSprite(V v,float2 st){
 uint mode=(uint)round(v.effect.x);
 // Quantize point samples before adding a potentially much larger offset.
 // Otherwise rounding can nudge UVs just below an integer into its neighbor.
 if(v.effect.w>=4096)st=(clamp(floor(st*2048),0,2047)+.5+v.region.xy)/1024;
 float4 c=unpackColor(tex(st,(mode>>1)&63),(mode>>7)&3);
 if(mode&1)c.rgb*=c.a;
 return c;
}
float4 spritePS(V v):SV_TARGET {return sampleSprite(v,v.uv)*v.tint;}
float4 shade(V v,float2 pixel){
 clip(float4(v.pos-v.clipbox.xy,v.clipbox.zw-v.pos));
 float2 st=v.effect.w<0?(pixel-v.region.xy)*v.region.zw:v.uv;
 float visibility=1;
 [unroll] for(int j=0;j<4;j++){
  Mask m=maps[j];
  if(m.u.w>0){
   float2 uv=float2(dot(m.u.xyz,float3(v.pos,1)),dot(m.v.xyz,float3(v.pos,1)));
   if(all(uv>=m.rect.xy)&&all(uv<=m.rect.zw)){
    uint maskFlags=(uint)m.v.w;
    float4 z=unpackColor(maskTex[j].SampleLevel(samp,uv,0),maskFlags>>1);
    // Rendered masks are already premultiplied. Canvas uploads are straight.
    float2 premult=(maskFlags&1)?z.xy:z.xy*z.a;
    if(m.u.w<1.5)visibility*=saturate(1-z.a+premult.x);
    else if(m.u.w<2.5){
     float2 delta=premult-.5*z.a;
     st+=float2(dot(m.disp.xy,delta),dot(m.disp.zw,delta));
    }
   }
  }
 }
 float4 c=sampleSprite(v,st);
 if(v.effect.y>0){
  uint formats=(uint)round(v.effect.x);
  float4 l=unpackColor(lights.Sample(samp,v.uv),(formats>>9)&3);
  if(l.a>0)c.rgb*=l.rgb;
  if(unpackColor(fog.Sample(samp,v.uv),(formats>>11)&3).a>0)c.rgb=lerp(.5,dot(c.rgb,float3(.2125,.7154,.0721)),1.03)*c.a;
 }
 if(c.a>0 && v.effect.z!=1)c.rgb=pow(saturate(c.rgb),1/max(.01,v.effect.z));
 if(v.adjust.x!=0 || v.adjust.y!=1 || v.adjust.z!=1 || v.adjust.w!=1){
  float3 axis=float3(.57735027,.57735027,.57735027);
  float cs=cos(v.adjust.x);
  float3 rgb=c.rgb*cs+cross(axis,c.rgb)*sin(v.adjust.x)+axis*dot(axis,c.rgb)*(1-cs);
  rgb=lerp(dot(rgb,float3(.2125,.7154,.0721)),rgb,v.adjust.y);
  c.rgb=clamp(((rgb-.5*c.a)*v.adjust.w+.5*c.a)*v.adjust.z,0,c.a);
 }
 return c*v.tint*visibility;
}
float4 ps(V v):SV_TARGET {return shade(v,v.p.xy);}
)"
