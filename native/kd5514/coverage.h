// SPDX-License-Identifier: MPL-2.0
#pragma once
// One uint per 16x16 group, four row-major 8x8 tiles. Each two-bit
// pair records any color/alpha and any non-opaque texel respectively.
static constexpr char coverageShader[]=R"(
Texture2D<float4> layer:register(t0);
RWBuffer<uint> flags:register(u0);
groupshared uint bits;
[numthreads(8,8,1)]
void cs(uint3 group:SV_GroupID,uint index:SV_GroupIndex){
 if(!index)bits=0;
 GroupMemoryBarrierWithGroupSync();
 uint w,h;layer.GetDimensions(w,h);
 uint mask=0;
 for(uint i=index;i<400;i+=64){
  uint x=i%20,y=i/20;
  int2 p=int2(group.xy*16)+int2(x,y)-2;
  float4 c=layer.Load(int3(clamp(p,int2(0,0),int2(w-1,h-1)),0));
  // Share the two-texel halo between adjacent tiles without extra loads.
  uint flags=(any(c>0)?1u:0u)|(c.a<1?2u:0u);
  uint columns=(x<12?1u:0u)|(x>=8?4u:0u);
  uint rows=(y<12?1u:0u)|(y>=8?16u:0u);
  mask|=flags*columns*rows;
 }
 InterlockedOr(bits,mask);
 GroupMemoryBarrierWithGroupSync();
 if(!index)flags[group.y*((w+15)/16)+group.x]=bits;
}
)";
struct Coverage {
 unsigned x=0,y=0,width=0,height=0;
 ComPtr<ID3D11Buffer> readback;
 vector<unsigned> flags;
};
struct TileRect {unsigned l,t,r,b;};
struct TilePlan {bool valid=false;vector<TileRect> rects;};
struct Grid {
 float x,y,right,bottom;
 unsigned width,height;
 vector<unsigned char> opaque;
};
