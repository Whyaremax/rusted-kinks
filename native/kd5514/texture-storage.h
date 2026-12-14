// SPDX-License-Identifier: MPL-2.0
#pragma once
#include <cstddef>
#include <cstdint>
#include <vector>

// Compact only exact matches. RGB under fully transparent pixels still
// contributes to a bilinear sample, so it must participate in the test.
namespace rk {
enum Channels : unsigned { RGBA = 0, GrayAlpha = 1, Gray = 2, BlackAlpha = 3 };
struct Packed {
 Channels channels = RGBA;
 bool solid = false;
 std::vector<std::uint8_t> data;
};

inline Packed packUpload(const void* pixels,std::size_t count) {
 Packed out;
 // Tiny uploads rarely save even one allocation page.
 if(!pixels||count<1024)return out;
 const auto* p=static_cast<const std::uint8_t*>(pixels);
 bool solid=true,gray=true,opaque=true,black=true;
 for(std::size_t i=0;i<count;i++){
  const auto* q=p+4*i;
  solid=solid&&q[0]==p[0]&&q[1]==p[1]&&q[2]==p[2]&&q[3]==p[3];
  gray=gray&&q[0]==q[1]&&q[1]==q[2];
  if(!gray&&!solid)return out; // fast path for ordinary color textures
  opaque=opaque&&q[3]==255;
  black=black&&q[0]==0;
 }
 if(solid){out.solid=true;return out;}
 if(opaque||black){
  out.channels=opaque?Gray:BlackAlpha;
  out.data.resize(count);
  const auto* v=p+(opaque?0:3);
  for(std::size_t i=0;i<count;i++)out.data[i]=v[4*i];
 }else{
  out.channels=GrayAlpha;
  out.data.resize(count*2);
  for(std::size_t i=0;i<count;i++){
   out.data[2*i]=p[4*i];
   out.data[2*i+1]=p[4*i+3];
  }
 }
 return out;
}
}
