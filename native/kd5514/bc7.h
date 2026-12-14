// SPDX-License-Identifier: MPL-2.0
#pragma once
#include <cstdint>
#include <cstring>
#include <vector>

// BC7 mode 6. One RGBA endpoint pair and sixteen 4-bit interpolation
// weights per 4x4 block. The first texel has a 3-bit index, so orient the
// endpoint pair before packing. Input and output are both straight RGBA.
namespace rkbc7 {
using Byte = unsigned char;
inline void block(const Byte* src, unsigned pitch, Byte* dst) {
    int lo[4]={255,255,255,255}, hi[4]={};
    for(unsigned y=0;y<4;y++){
        const auto* row=src+y*pitch;
        for(unsigned x=0;x<4;x++){
            for(int c=0;c<4;c++){
                const int v=row[x*4+c];
                if(v<lo[c])lo[c]=v;
                if(v>hi[c])hi[c]=v;
            }
        }
    }
    // Preserve negative channel correlations (e.g. red to blue). Choose
    // the longest channel as a seed, then project every texel onto it.
    int axis=0;
    for(int c=1;c<4;c++)if(hi[c]-lo[c]>hi[axis]-lo[axis])axis=c;
    int cov[4]={};
    for(unsigned y=0;y<4;y++)for(unsigned x=0;x<4;x++){
        const auto* p=src+y*pitch+x*4;
        const int d=2*p[axis]-hi[axis]-lo[axis];
        for(int c=0;c<4;c++)cov[c]+=d*(2*p[c]-hi[c]-lo[c]);
    }
    int a[4],b[4],dir[4],norm=0;
    for(int c=0;c<4;c++){
        a[c]=cov[c]<0?hi[c]:lo[c];
        b[c]=cov[c]<0?lo[c]:hi[c];
    }
    // All channels of an endpoint share the low bit. In particular, keep
    // alpha 0/255 exact for transparent and opaque constant-color blocks.
    for(int c=0;c<4;c++){
        a[c]=(a[c]&254)|(a[3]&1);
        b[c]=(b[c]&254)|(b[3]&1);
        dir[c]=b[c]-a[c];
        norm+=dir[c]*dir[c];
    }
    uint64_t indices=0;
    if(norm){
        for(unsigned y=0;y<4;y++)for(unsigned x=0;x<4;x++){
            const auto* p=src+y*pitch+x*4;
            int dot=0;
            for(int c=0;c<4;c++)dot+=(int(p[c])-a[c])*dir[c];
            int q=(dot*15+norm/2)/norm;
            q=q<0?0:q>15?15:q;
            if(!p[3]&&a[3]!=b[3])q=a[3]==0?0:15;
            if(p[3]==255&&a[3]!=b[3])q=a[3]==255?0:15;
            indices|=uint64_t(q)<<(4*(y*4+x));
        }
    }
    const bool flip=(indices&8)!=0;
    const int* u=flip?b:a;
    const int* v=flip?a:b;
    if(flip)indices=~indices;
    uint64_t bits=0x40;
    for(unsigned c=0;c<4;c++){
        bits|=uint64_t(u[c]>>1)<<(7+c*14);
        bits|=uint64_t(v[c]>>1)<<(14+c*14);
    }
    bits|=uint64_t(u[3]&1)<<63;
    const uint64_t tail=uint64_t(v[3]&1)|((indices&7)<<1)|(indices&~uint64_t(15));
    std::memcpy(dst,&bits,8);
    std::memcpy(dst+8,&tail,8);
}
inline bool encode(unsigned w,unsigned h,const void* rgba,std::vector<Byte>& out) {
    // Do not pad subrects or touch small, frequently replaced UI textures.
    if(!rgba||!w||!h||w>8192||h>8192||((w|h)&3)||w*h<16384)return false;
    out.resize(w*h);
    auto* src=static_cast<const Byte*>(rgba);
    for(unsigned y=0;y<h;y+=4)
        for(unsigned x=0;x<w;x+=4)
            block(src+(y*w+x)*4,w*4,out.data()+y*w+x*4);
    return true;
}
} // namespace rkbc7
