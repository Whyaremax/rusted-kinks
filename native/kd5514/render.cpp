// SPDX-License-Identifier: MPL-2.0
#define NOMINMAX
#include <windows.h>
#include <delayimp.h>
#include <d3d11_1.h>
#include <dxgi1_4.h>
#include <d3dcompiler.h>
#include <wrl/client.h>
#include <node_api.h>
#include <algorithm>
#include <atomic>
#include <cstring>
#include <cmath>
#include <string>
#include <vector>
#include <deque>
#include <thread>
#include <mutex>
#include <condition_variable>
#include <unordered_map>
#include <stdexcept>
#include "texture-storage.h"
#include "bc7.h"
using Microsoft::WRL::ComPtr;
using namespace std;
static FARPROC WINAPI host(unsigned type,PDelayLoadInfo info){
 if(type==dliNotePreLoadLibrary && !_stricmp(info->szDll,"node.exe"))
  return reinterpret_cast<FARPROC>(GetModuleHandleW(nullptr));
 return nullptr;
}
extern "C" const PfnDliHook __pfnDliNotifyHook2=host;
static void check(HRESULT hr){if(FAILED(hr))throw runtime_error("DX11 HRESULT "+to_string(unsigned(hr)));}
#define require(ok) do{if(!(ok))throw runtime_error("Invalid KD11 command at line "+to_string(__LINE__));}while(false)
static constexpr unsigned limit=16384;
static string adapterName(IDXGIAdapter* gpu){
 DXGI_ADAPTER_DESC a={};check(gpu->GetDesc(&a));
 char utf[512]={};WideCharToMultiByte(CP_UTF8,0,a.Description,-1,utf,512,nullptr,nullptr);return utf;
}
static constexpr char shader[]=R"(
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
// Use a fixed sample position for each pass. This keeps overlapping
// translucent portrait layers identical when a quad is split into tiles.
cbuffer AAIndex:register(b1){uint indexAA;}
float4 portraitPS(V v):SV_TARGET {
 float2 pixel=floor(v.p.xy)+0.5+GetRenderTargetSamplePosition(indexAA);
 return shade(v,pixel);
}
// Resolve only the pixels being presented, without disturbing the retained
// multisample target. The source and destination are linear RGBA8 UNORM.
Texture2DMS<float4> retainedSamples:register(t22);
Texture2D<float4> resolvedBytes:register(t23);
float4 screenVS(uint n:SV_VertexID):SV_POSITION {
 return float4(n==1?3:-1,n==2?-3:1,0,1);
}
float4 expandPS(float4 p:SV_POSITION):SV_TARGET {
 return unpackColor(source[0].Load(int3(p.xy,0)),(uint)maps[0].u.x);
}
// Have the actual adapter resolve every possible 8-bit sample sum once.
// The result is a 2-16 KiB lookup texture. No readback, driver assumptions
// or half-way rounding differences between full frames and small updates.
float4 calibrationPS(float4 p:SV_POSITION,uint i:SV_SampleIndex):SV_TARGET {
 uint value=((uint)p.x+i)/GetRenderTargetSampleCount();
 return float4(value,value,value,value)/255;
}
float4 resolved(uint4 sum){
 return float4(resolvedBytes.Load(int3(sum.r,0,0)).r,resolvedBytes.Load(int3(sum.g,0,0)).g,
               resolvedBytes.Load(int3(sum.b,0,0)).b,resolvedBytes.Load(int3(sum.a,0,0)).a);
}
float4 resolve2(float4 p:SV_POSITION):SV_TARGET {
 int2 q=int2(p.xy);
 float4 a=retainedSamples.Load(q,0),b=retainedSamples.Load(q,1);
 [branch] if(all(a==b))return a;
 return resolved((uint4)(round(a*255)+round(b*255)));
}
float4 resolve4(float4 p:SV_POSITION):SV_TARGET {
 int2 q=int2(p.xy);
 float4 a=retainedSamples.Load(q,0),b=retainedSamples.Load(q,1);
 float4 c=retainedSamples.Load(q,2),d=retainedSamples.Load(q,3);
 [branch] if(all(a==b)&&all(a==c)&&all(a==d))return a;
 return resolved((uint4)(round(a*255)+round(b*255)+round(c*255)+round(d*255)));
}
float4 resolveWide(float4 p:SV_POSITION):SV_TARGET {
 uint w,h,n;retainedSamples.GetDimensions(w,h,n);
 uint4 sum=0;
 for(uint i=0;i<n;i++)sum+=(uint4)round(retainedSamples.Load(int2(p.xy),i)*255);
 return resolved(sum);
}
// The retained surface is already shaded once per subpixel. Average the
// complete grid, using output pixel coordinates even during partial updates.
Texture2D<float4> supersampled:register(t24);
float4 resolveSSAA(float4 p:SV_POSITION):SV_TARGET {
 int2 origin=int2(p.xy)*SS_GRID;
 float4 sum=0;
 [loop] for(int y=0;y<SS_GRID;y++)
  [loop] for(int x=0;x<SS_GRID;x++)
   sum+=supersampled.Load(int3(origin+int2(x,y),0));
 return sum/(SS_GRID*SS_GRID);
}
)";
#include "coverage.h"
struct Texture {
 Coverage coverage;
 ComPtr<ID3D11Texture2D> pixels;
 ComPtr<ID3D11RenderTargetView> target;
 ComPtr<ID3D11ShaderResourceView> srv;
 unsigned w=0,h=0;
 rk::Channels channels=rk::RGBA;
 unsigned storageSaved=0,solidPixel=0;
 bool page=false,white=false,encoded=false;
};
struct Instance {float v[28];};
struct Key {unsigned id,blend,sampler,light,fog;bool fine=false;};
static LRESULT CALLBACK pane(HWND h,UINT m,WPARAM w,LPARAM l){
 if(m==WM_NCHITTEST)return HTTRANSPARENT;
 if(m==WM_ERASEBKGND)return 1;
 if(m==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
 return DefWindowProcW(h,m,w,l);
}
// GPU timings are optional. Only the render thread touches queries and the
// immediate context. The N-API thread reads a copy of the completed totals.
struct GpuStats {
 int enabled=0;
 UINT64 samples=0,draws=0,dropped=0;
 double ms=0;
};
struct GpuClock {
 struct Slot {
  ComPtr<ID3D11Query> range,start,end;
  unsigned draws=0;
  bool presented=false;
 };
 static constexpr unsigned capacity=8;
 Slot slots[capacity];
 unsigned head=0,count=0;
 GpuStats totals;
 void poll(ID3D11DeviceContext* ctx){
  // Never spin, flush, or block an idle window waiting for a timestamp.
  while(count){
   auto& s=slots[head];
   D3D11_QUERY_DATA_TIMESTAMP_DISJOINT range={};
   UINT64 first=0,last=0;
   auto read=[&](ID3D11Query* q,void* p,UINT size){
    const HRESULT hr=ctx->GetData(q,p,size,D3D11_ASYNC_GETDATA_DONOTFLUSH);
    if(FAILED(hr))totals.enabled=-1;
    return hr==S_OK;
   };
   if(!read(s.range.Get(),&range,sizeof(range))||!read(s.start.Get(),&first,sizeof(first))||
      !read(s.end.Get(),&last,sizeof(last)))return;
   if(s.presented){
    if(range.Disjoint||!range.Frequency||last<first)totals.dropped++;
    else{
     totals.ms+=1000.0*double(last-first)/double(range.Frequency);
     totals.draws+=s.draws;totals.samples++;
    }
   }
   head=(head+1)%capacity;count--;
  }
 }
 Slot* begin(ID3D11Device* d,ID3D11DeviceContext* ctx,unsigned draws){
  if(totals.enabled!=1||count==capacity)return nullptr;
  auto& s=slots[(head+count)%capacity];
  if(!s.range){
   const D3D11_QUERY_DESC disjoint={D3D11_QUERY_TIMESTAMP_DISJOINT,0},stamp={D3D11_QUERY_TIMESTAMP,0};
   if(FAILED(d->CreateQuery(&disjoint,&s.range))||FAILED(d->CreateQuery(&stamp,&s.start))||
      FAILED(d->CreateQuery(&stamp,&s.end))){
    totals.enabled=-1;return nullptr;
   }
  }
  s.draws=draws;
  ctx->Begin(s.range.Get());ctx->End(s.start.Get());
  return &s;
 }
 void finish(ID3D11DeviceContext* ctx,Slot* s,unsigned draws,bool presented){
  if(!s){if(presented&&totals.enabled==1)totals.dropped++;return;}
  ctx->End(s->end.Get());ctx->End(s->range.Get());
  s->draws=draws-s->draws;s->presented=presented;count++;
 }
};
struct Engine {
 HWND hwnd=nullptr;
 ComPtr<ID3D11Device> d; ComPtr<ID3D11DeviceContext> ctx; ComPtr<IDXGISwapChain> swap;
 ComPtr<ID3D11Texture2D> back;
 ComPtr<IDXGISwapChain1> chain;
 ComPtr<ID3D11RenderTargetView> display;
 ComPtr<ID3D11ShaderResourceView> retainedView,rounding;
 ComPtr<ID3D11VertexShader> screenVS;
 ComPtr<ID3D11PixelShader> resolvePS;
 ComPtr<ID3D11PixelShader> expandPS;
 atomic<long long> storageSaved{0};
 atomic<unsigned> compactTextures{0};
 atomic<long long> bc7BytesSaved{0};
 atomic<unsigned> bc7Textures{0};
 atomic<unsigned> partialPresents{0},partialFallbacks{0};
 atomic<unsigned long long> presentPixels{0};
 ComPtr<ID3D11DeviceContext1> ctx1;
 ComPtr<ID3D11Buffer> layers,indices[32];
 float mappings[64]={};unsigned masks[4]={},maskCount=0;bool resetMasks=false;
 ComPtr<ID3D11Buffer> vb; ComPtr<ID3D11InputLayout> layout;
 ComPtr<ID3D11VertexShader> vs; ComPtr<ID3D11PixelShader> ps,portraitPS,spritePS;
 ID3D11PixelShader* boundPS=nullptr;
 unsigned msaaMask=1;
 UINT64 aaBytes=0;
 unsigned requested=1,sampleCount=1,grid=1;bool samplePortrait=false,plain=true;
 atomic<unsigned> resolves{0},portraitBatches{0};
 ComPtr<ID3D11SamplerState> samples[2]; ComPtr<ID3D11BlendState> blends[4];
 ComPtr<ID3D11RasterizerState> raster;
 unordered_map<unsigned,Texture> textures;
 unsigned bound[16]={},count=0;
 unsigned cursor=0,activeBlend=~0u;
 vector<Instance> batch; Key key={}; unsigned current=0; float w=2000,h=1000;
 mutex lock; condition_variable ready; deque<vector<float>> queue; thread worker;
 GpuStats gpuStats;
 UINT64 timingSession=0;
 bool pollResults=false;
 // Recycle only small draw buffers. A one-off atlas upload must not set
 // the permanent high-water mark of the render queue.
 vector<float> recycle[2];
 unsigned reusedBuffers=0;
 bool bc7=false,bc7Supported=false;
 atomic<bool> stop{false},capture{false};
 atomic<unsigned> frames{0},calls{0},quads{0},pending{0},uploads{0};
 atomic<long long> bytes{0}; atomic<unsigned long long> submitUs{0};
 string adapter,error; vector<unsigned char> shot;
 atomic<bool> refresh{true};
 atomic<unsigned> unchanged{0};
 #include "portrait.inl"
 ComPtr<ID3DBlob> compile(const char* name,const char* profile){
  ComPtr<ID3DBlob> b,e;
  auto side=to_string(grid);
  D3D_SHADER_MACRO defines[]={{"SS_GRID",side.c_str()},{nullptr,nullptr}};
  HRESULT hr=D3DCompile(shader,sizeof(shader)-1,nullptr,defines,nullptr,name,profile,D3DCOMPILE_OPTIMIZATION_LEVEL3,0,&b,&e);
  if(FAILED(hr)&&e)throw runtime_error((char*)e->GetBufferPointer());check(hr);return b;
 }
 void init(HWND parent,unsigned width,unsigned height,unsigned aa,bool portrait,unsigned scale,bool compress){
  require(aa==1||aa==2||aa==4||aa==8||aa==16||aa==32);
  require(scale>=1&&scale<=32&&(scale==1||aa==1));
  requested=aa*scale*scale;
  require(IsWindow(parent)&&width>0&&height>0&&width<=8192&&height<=8192);
  WNDCLASSW wc={};wc.lpfnWndProc=pane;wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=L"KD11View";
  RegisterClassW(&wc);
  hwnd=CreateWindowExW(WS_EX_NOACTIVATE|WS_EX_TRANSPARENT,wc.lpszClassName,L"",WS_CHILD,0,0,1,1,parent,nullptr,wc.hInstance,nullptr);
  require(hwnd!=nullptr);
  DXGI_SWAP_CHAIN_DESC desc={};desc.BufferDesc.Width=width;desc.BufferDesc.Height=height;
  desc.BufferDesc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;desc.SampleDesc.Count=1;desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
  desc.BufferCount=2;desc.OutputWindow=hwnd;desc.Windowed=TRUE;desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
  D3D_FEATURE_LEVEL fl=D3D_FEATURE_LEVEL_11_0;
  check(D3D11CreateDeviceAndSwapChain(nullptr,D3D_DRIVER_TYPE_HARDWARE,nullptr,0,&fl,1,D3D11_SDK_VERSION,&desc,&swap,&d,nullptr,&ctx));
  ComPtr<IDXGIDevice> dx;check(d.As(&dx));ComPtr<IDXGIAdapter> gpu;check(dx->GetAdapter(&gpu));adapter=adapterName(gpu.Get());
  UINT bcFlags=0;
  bc7Supported=SUCCEEDED(d->CheckFormatSupport(DXGI_FORMAT_BC7_UNORM,&bcFlags))&&
   (bcFlags&D3D11_FORMAT_SUPPORT_TEXTURE2D)&&(bcFlags&D3D11_FORMAT_SUPPORT_SHADER_SAMPLE);
  bc7=compress&&bc7Supported;
  Texture& view=textures[0];view.w=width;view.h=height;check(swap->GetBuffer(0,IID_PPV_ARGS(&back)));
  swap.As(&chain);
  D3D11_TEXTURE2D_DESC retained={};back->GetDesc(&retained);retained.MiscFlags=0;retained.BindFlags=D3D11_BIND_RENDER_TARGET;
  // The flip chain stays single-sampled. Retain *all* samples across partial redraws.
  // Never resolve an unchanged frame. Fall back when unsupported or under memory pressure.
  UINT support=0;
  const UINT needed=D3D11_FORMAT_SUPPORT_MULTISAMPLE_RENDERTARGET|D3D11_FORMAT_SUPPORT_MULTISAMPLE_RESOLVE;
  DXGI_ADAPTER_DESC adapterDesc={};check(gpu->GetDesc(&adapterDesc));
  aaBytes=max<UINT64>(adapterDesc.DedicatedVideoMemory,adapterDesc.SharedSystemMemory/2);
  ComPtr<IDXGIAdapter3> gpu3;DXGI_QUERY_VIDEO_MEMORY_INFO mem={};
  if(SUCCEEDED(gpu.As(&gpu3))&&SUCCEEDED(gpu3->QueryVideoMemoryInfo(0,DXGI_MEMORY_SEGMENT_GROUP_LOCAL,&mem))&&mem.Budget)
   aaBytes=mem.Budget-min(mem.Budget,mem.CurrentUsage);
  aaBytes-=aaBytes/4; // leave room for atlases, transient targets and the desktop
  if(SUCCEEDED(d->CheckFormatSupport(retained.Format,&support))&&(support&needed)==needed){
   for(unsigned n=2;n<=32;n*=2){
    UINT levels=0;
    if(SUCCEEDED(d->CheckMultisampleQualityLevels(retained.Format,n,&levels))&&levels)msaaMask|=n;
   }
  }
  auto allocate=[&](unsigned n,unsigned side){
   if(width*side>D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION||height*side>D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION||
      4ull*width*height*n*side*side>aaBytes)return false;
   auto descAA=retained;
   descAA.Width=width*side;descAA.Height=height*side;descAA.SampleDesc={n,0};
   descAA.BindFlags=D3D11_BIND_RENDER_TARGET|D3D11_BIND_SHADER_RESOURCE;
   ComPtr<ID3D11Texture2D> surface;ComPtr<ID3D11RenderTargetView> target;
   if(FAILED(d->CreateTexture2D(&descAA,nullptr,&surface))){
    if(side>1)return false;
    descAA.BindFlags=D3D11_BIND_RENDER_TARGET;
    if(FAILED(d->CreateTexture2D(&descAA,nullptr,&surface)))return false;
   }
   if(FAILED(d->CreateRenderTargetView(surface.Get(),nullptr,&target)))return false;
   if(side>1&&FAILED(d->CreateShaderResourceView(surface.Get(),nullptr,&retainedView)))return false;
   view.pixels=surface;view.target=target;sampleCount=n;grid=side;return true;
  };
  for(unsigned side=scale;side>1;--side)if(allocate(1,side))break;
  for(unsigned n=aa;n>1;n/=2)if((msaaMask&n)&&allocate(n,1))break;
  if(!view.pixels){

   retained.BindFlags=D3D11_BIND_RENDER_TARGET;
   retained.SampleDesc={1,0};
   check(d->CreateTexture2D(&retained,nullptr,&view.pixels));
   check(d->CreateRenderTargetView(view.pixels.Get(),nullptr,&view.target));
  }
  check(ctx.As(&ctx1));
  auto v=compile("vs","vs_5_0"),p=compile("ps","ps_5_0");
  check(d->CreateVertexShader(v->GetBufferPointer(),v->GetBufferSize(),nullptr,&vs));
  check(d->CreatePixelShader(p->GetBufferPointer(),p->GetBufferSize(),nullptr,&ps));
  boundPS=ps.Get();
  try{
   auto basic=compile("spritePS","ps_5_0");
   check(d->CreatePixelShader(basic->GetBufferPointer(),basic->GetBufferSize(),nullptr,&spritePS));
  }catch(const runtime_error&){spritePS.Reset();}
  if(grid>1||(chain&&sampleCount>1)){
   try{
    auto triangle=compile("screenVS","vs_5_0");
    auto resolve=compile(grid>1?"resolveSSAA":sampleCount>4?"resolveWide":sampleCount==4?"resolve4":"resolve2","ps_5_0");
    check(d->CreateRenderTargetView(back.Get(),nullptr,&display));
    if(!retainedView)check(d->CreateShaderResourceView(view.pixels.Get(),nullptr,&retainedView));
    check(d->CreateVertexShader(triangle->GetBufferPointer(),triangle->GetBufferSize(),nullptr,&screenVS));
    check(d->CreatePixelShader(resolve->GetBufferPointer(),resolve->GetBufferSize(),nullptr,&resolvePS));
    if(grid==1)calibrate(compile("calibrationPS","ps_5_0").Get());
   }catch(const runtime_error&){if(grid>1)throw;chain.Reset();partialFallbacks++;}
  }
  if(portrait&&sampleCount>1){
   try{
    for(UINT i=0;i<sampleCount;i++){
     D3D11_BUFFER_DESC indexDesc={};indexDesc.ByteWidth=16;
     indexDesc.Usage=D3D11_USAGE_IMMUTABLE;indexDesc.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
     UINT values[4]={i,0,0,0};D3D11_SUBRESOURCE_DATA sd={values,0,0};
     check(d->CreateBuffer(&indexDesc,&sd,&indices[i]));
    }
    auto fine=compile("portraitPS","ps_5_0");
    samplePortrait=SUCCEEDED(d->CreatePixelShader(fine->GetBufferPointer(),fine->GetBufferSize(),nullptr,&portraitPS));
   }catch(const runtime_error&){samplePortrait=false;}
  }
  D3D11_INPUT_ELEMENT_DESC fields[7]={};
  for(unsigned i=0;i<7;i++)fields[i]={"TEXCOORD",i,DXGI_FORMAT_R32G32B32A32_FLOAT,0,i*16,D3D11_INPUT_PER_INSTANCE_DATA,1};
  check(d->CreateInputLayout(fields,7,v->GetBufferPointer(),v->GetBufferSize(),&layout));
  D3D11_BUFFER_DESC mb={};mb.ByteWidth=sizeof(mappings);mb.BindFlags=D3D11_BIND_CONSTANT_BUFFER;
  D3D11_SUBRESOURCE_DATA zero={mappings,0,0};
  check(d->CreateBuffer(&mb,&zero,&layers));ctx->PSSetConstantBuffers(0,1,layers.GetAddressOf());
  D3D11_BUFFER_DESC buf={};buf.ByteWidth=limit*sizeof(Instance);buf.Usage=D3D11_USAGE_DYNAMIC;buf.BindFlags=D3D11_BIND_VERTEX_BUFFER;buf.CPUAccessFlags=D3D11_CPU_ACCESS_WRITE;
  check(d->CreateBuffer(&buf,nullptr,&vb));
  for(int i=0;i<2;i++){
   D3D11_SAMPLER_DESC s={};s.AddressU=s.AddressV=s.AddressW=D3D11_TEXTURE_ADDRESS_CLAMP;s.Filter=i?D3D11_FILTER_MIN_MAG_MIP_LINEAR:D3D11_FILTER_MIN_MAG_MIP_POINT;
   s.MaxLOD=D3D11_FLOAT32_MAX;s.ComparisonFunc=D3D11_COMPARISON_NEVER;s.MaxAnisotropy=1;check(d->CreateSamplerState(&s,&samples[i]));
  }
  for(int i=0;i<4;i++){
   D3D11_BLEND_DESC b={};auto& t=b.RenderTarget[0];t.BlendEnable=TRUE;
   t.SrcBlend=i==2?D3D11_BLEND_DEST_COLOR:D3D11_BLEND_ONE;
   t.DestBlend=i==1?D3D11_BLEND_ONE:i==3?D3D11_BLEND_INV_SRC_COLOR:D3D11_BLEND_INV_SRC_ALPHA;
   t.SrcBlendAlpha=D3D11_BLEND_ONE;t.DestBlendAlpha=D3D11_BLEND_INV_SRC_ALPHA;
   t.BlendOp=t.BlendOpAlpha=D3D11_BLEND_OP_ADD;t.RenderTargetWriteMask=15;check(d->CreateBlendState(&b,&blends[i]));
  }
  D3D11_RASTERIZER_DESC r={};r.FillMode=D3D11_FILL_SOLID;r.CullMode=D3D11_CULL_NONE;r.MultisampleEnable=sampleCount>1;r.ScissorEnable=TRUE;r.DepthClipEnable=TRUE;
  check(d->CreateRasterizerState(&r,&raster));ctx->RSSetState(raster.Get());
  UINT stride=sizeof(Instance),offset=0;
  ctx->IASetVertexBuffers(0,1,vb.GetAddressOf(),&stride,&offset);ctx->IASetInputLayout(layout.Get());
  ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);ctx->VSSetShader(vs.Get(),nullptr,0);ctx->PSSetShader(ps.Get(),nullptr,0);
  ID3D11SamplerState* states[]={samples[1].Get(),samples[0].Get()};ctx->PSSetSamplers(0,2,states);
  batch.reserve(1024);
  initCoverage();
  worker=thread([this]{run();});
 }
 unsigned channelsOf(unsigned id)const{
  return id&&id!=current?unsigned(textures.at(id).channels):0;
 }
 void flush(){
  if(batch.empty()){count=0;plain=true;return;}
  // Append until the instance buffer wraps. Previously even a one-quad
  // batch discarded the entire dynamic buffer.
  if(cursor+batch.size()>limit)cursor=0;
  D3D11_MAPPED_SUBRESOURCE m={};
  check(ctx->Map(vb.Get(),0,cursor?D3D11_MAP_WRITE_NO_OVERWRITE:D3D11_MAP_WRITE_DISCARD,0,&m));
  memcpy(static_cast<Instance*>(m.pData)+cursor,batch.data(),batch.size()*sizeof(Instance));
  ctx->Unmap(vb.Get(),0);
  auto get=[&](unsigned id){return id&&id!=current?textures.at(id).srv.Get():nullptr;};
  ID3D11ShaderResourceView* resources[22]={};
  for(unsigned i=0;i<maskCount;i++){
   resources[18+i]=get(masks[i]);
   auto& flags=mappings[i*16+7];
   flags=(flags>0?1.f:0.f)+2.f*channelsOf(masks[i]);
  }
  if(maskCount||resetMasks)ctx->UpdateSubresource(layers.Get(),0,nullptr,mappings,0,0);
  resetMasks=maskCount>0;maskCount=0;
  if(resetMasks)memset(mappings,0,sizeof(mappings));
  for(unsigned i=0;i<count;i++)resources[i]=get(bound[i]);
  resources[16]=get(key.light);resources[17]=get(key.fog);
  ctx->PSSetShaderResources(0,22,resources);count=0;
  if(activeBlend!=key.blend){
   activeBlend=key.blend;ctx->OMSetBlendState(blends[activeBlend].Get(),nullptr,~0u);
  }
  auto shaderPS=key.fine?portraitPS.Get():plain&&!resetMasks&&spritePS?spritePS.Get():ps.Get();
  if(boundPS!=shaderPS){boundPS=shaderPS;ctx->PSSetShader(boundPS,nullptr,0);}
  plain=true;
  const unsigned passes=key.fine?sampleCount:1;
  if(key.fine)portraitBatches++;
  for(unsigned i=0;i<passes;i++){
   if(key.fine){
    ctx->PSSetConstantBuffers(1,1,indices[i].GetAddressOf());
    ctx->OMSetBlendState(blends[activeBlend].Get(),nullptr,1u<<i);
   }
   ctx->DrawInstanced(4,UINT(batch.size()),0,cursor);
  }
  if(key.fine)activeBlend=~0u;
  cursor+=UINT(batch.size());calls+=passes;quads+=passes*unsigned(batch.size());batch.clear();
 }
 void erase(unsigned id){
  auto it=textures.find(id);
  if(it!=textures.end()&&it->second.coverage.width)previousLayers.clear();
  if(it!=textures.end()){
   auto& t=it->second;
   if(t.encoded){bc7BytesSaved-=t.storageSaved;bc7Textures--;}
   else if(t.storageSaved){storageSaved-=t.storageSaved;compactTextures--;}
   savedBytes-=savings(t);bytes-=4LL*t.w*t.h-t.storageSaved;textures.erase(it);
  }
 }
 void create(unsigned id,unsigned width,unsigned height,const float* pixels,bool page=false,bool allowBC7=false){
  require(id&&width&&height&&width<=8192&&height<=8192);
  erase(id);require(textures.size()<32768&&bytes+4LL*width*height<=4096LL*1024*1024);
  auto& t=textures[id]; t.w=width;t.h=height;t.page=page;
  if(pixels&&width==1&&height==1){
   unsigned pixel;memcpy(&pixel,pixels,sizeof(pixel));t.white=pixel==0xffffffffu;
  }
  D3D11_TEXTURE2D_DESC desc={};desc.Width=width;desc.Height=height;desc.MipLevels=1;desc.ArraySize=1;
  desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;desc.SampleDesc.Count=1;
  desc.BindFlags=D3D11_BIND_SHADER_RESOURCE|(pixels||page?0:D3D11_BIND_RENDER_TARGET);
  D3D11_SUBRESOURCE_DATA init={pixels,width*4,0};
  if(pixels&&!page){
   auto packed=rk::packUpload(pixels,size_t(width)*height);
   if(packed.solid){
    desc.Width=desc.Height=1;init.SysMemPitch=4;
    memcpy(&t.solidPixel,pixels,4);t.storageSaved=4*(width*height-1);
   }else if(packed.channels!=rk::RGBA){
    auto narrow=desc;
    unsigned stride=packed.channels==rk::GrayAlpha?2u:1u;
    narrow.Format=stride==2?DXGI_FORMAT_R8G8_UNORM:DXGI_FORMAT_R8_UNORM;
    D3D11_SUBRESOURCE_DATA src={packed.data.data(),width*stride,0};
    if(SUCCEEDED(d->CreateTexture2D(&narrow,&src,&t.pixels))&&
       SUCCEEDED(d->CreateShaderResourceView(t.pixels.Get(),nullptr,&t.srv))){
     t.channels=packed.channels;t.storageSaved=(4-stride)*width*height;
    }else{t.srv.Reset();t.pixels.Reset();}
   }else if(allowBC7&&bc7&&!(width%4)&&!(height%4)){
    // BC7 filters and decodes directly in the texture unit. Leave mutable
    // pages and render targets in their original format. The upload itself
    // carries no information about future mask or lighting use.
    vector<unsigned char> blocks;
    if(rkbc7::encode(width,height,pixels,blocks)&&blocks.size()==size_t(width)*height){
     auto encoded=desc;encoded.Format=DXGI_FORMAT_BC7_UNORM;
     D3D11_SUBRESOURCE_DATA src={blocks.data(),width*4,0};
     if(SUCCEEDED(d->CreateTexture2D(&encoded,&src,&t.pixels))&&
        SUCCEEDED(d->CreateShaderResourceView(t.pixels.Get(),nullptr,&t.srv))){
      t.encoded=true;t.storageSaved=3*width*height;
     }else{t.srv.Reset();t.pixels.Reset();}
    }
   }
  }
  if(!t.srv){
   check(d->CreateTexture2D(&desc,pixels?&init:nullptr,&t.pixels));
   check(d->CreateShaderResourceView(t.pixels.Get(),nullptr,&t.srv));
  }
  if(!pixels&&!page)check(d->CreateRenderTargetView(t.pixels.Get(),nullptr,&t.target));
  if(t.encoded){bc7BytesSaved+=t.storageSaved;bc7Textures++;}
  else if(t.storageSaved){storageSaved+=t.storageSaved;compactTextures++;}
  bytes+=4LL*width*height-t.storageSaved;uploads++;
 }
 // A source can acquire a writable render target later. Keep the conversion
 // on the GPU, without filtering, tinting, blending or a readback.
 void promote(unsigned id,unsigned width,unsigned height,bool preserve){
  const auto& old=textures.at(id);require(!old.page);
  auto original=old.pixels;auto srv=old.srv;
  const auto channels=old.channels;const bool encoded=old.encoded;
  const unsigned pixel=old.solidPixel,compressed=old.storageSaved;
  create(id,width,height,nullptr);
  if(!preserve)return;
  auto& dst=textures.at(id);
  if(!compressed){ctx->CopyResource(dst.pixels.Get(),original.Get());return;}
  if(channels==rk::RGBA&&!encoded){
   float color[4];for(unsigned i=0;i<4;i++)color[i]=float((pixel>>(8*i))&255)/255.f;
   ctx->ClearRenderTargetView(dst.target.Get(),color);return;
  }
  if(!screenVS){
   auto triangle=compile("screenVS","vs_5_0");
   check(d->CreateVertexShader(triangle->GetBufferPointer(),triangle->GetBufferSize(),nullptr,&screenVS));
  }
  if(!expandPS){
   auto shaderCode=compile("expandPS","ps_5_0");
   check(d->CreatePixelShader(shaderCode->GetBufferPointer(),shaderCode->GetBufferSize(),nullptr,&expandPS));
  }
  D3D11_VIEWPORT vp={0,0,float(width),float(height),0,1};
  D3D11_RECT rect={0,0,LONG(width),LONG(height)};
  ctx->RSSetViewports(1,&vp);ctx->RSSetScissorRects(1,&rect);
  ctx->OMSetRenderTargets(1,dst.target.GetAddressOf(),nullptr);
  ctx->OMSetBlendState(nullptr,nullptr,~0u);activeBlend=~0u;
  ctx->IASetInputLayout(nullptr);ctx->VSSetShader(screenVS.Get(),nullptr,0);
  float info[64]={float(channels)};
  ctx->UpdateSubresource(layers.Get(),0,nullptr,info,0,0);
  ctx->PSSetShader(expandPS.Get(),nullptr,0);
  ctx->PSSetShaderResources(0,1,srv.GetAddressOf());
  ctx->Draw(3,0);
  ctx->UpdateSubresource(layers.Get(),0,nullptr,mappings,0,0);
  ctx->IASetInputLayout(layout.Get());ctx->VSSetShader(vs.Get(),nullptr,0);
  ctx->PSSetShader(boundPS,nullptr,0);
 }
 void calibrate(ID3DBlob* code){
  ComPtr<ID3D11PixelShader> calibrator;
  check(d->CreatePixelShader(code->GetBufferPointer(),code->GetBufferSize(),nullptr,&calibrator));
  D3D11_TEXTURE2D_DESC desc={};
  desc.Width=256*sampleCount;desc.Height=desc.MipLevels=desc.ArraySize=1;
  desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;desc.SampleDesc.Count=sampleCount;
  desc.BindFlags=D3D11_BIND_RENDER_TARGET;
  ComPtr<ID3D11Texture2D> input,table;
  ComPtr<ID3D11RenderTargetView> target;
  check(d->CreateTexture2D(&desc,nullptr,&input));
  check(d->CreateRenderTargetView(input.Get(),nullptr,&target));
  desc.SampleDesc.Count=1;desc.BindFlags=D3D11_BIND_SHADER_RESOURCE;
  check(d->CreateTexture2D(&desc,nullptr,&table));
  check(d->CreateShaderResourceView(table.Get(),nullptr,&rounding));
  ctx->OMSetRenderTargets(1,target.GetAddressOf(),nullptr);
  D3D11_VIEWPORT port={0,0,float(desc.Width),1,0,1};ctx->RSSetViewports(1,&port);
  ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  ctx->VSSetShader(screenVS.Get(),nullptr,0);ctx->PSSetShader(calibrator.Get(),nullptr,0);
  ctx->Draw(3,0);
  ctx->OMSetRenderTargets(0,nullptr,nullptr);
  ctx->ResolveSubresource(table.Get(),0,input.Get(),0,desc.Format);
  ctx->PSSetShaderResources(23,1,rounding.GetAddressOf());
 }
 void transferFull(){
  auto& t=textures.at(0);
  if(grid>1){
   RECT full={0,0,LONG(t.w),LONG(t.h)};
   transferRects(&full,1);return;
  }
  if(sampleCount>1){
   ctx->ResolveSubresource(back.Get(),0,t.pixels.Get(),0,DXGI_FORMAT_R8G8B8A8_UNORM);
   resolves++;
  }else ctx->CopyResource(back.Get(),t.pixels.Get());
 }
 void transferRects(const RECT* rects,unsigned n){
  // Every changed region is copied from the complete retained surface,
  // including overlaps with earlier frames. No reliance on back buffer age.
  if(sampleCount==1&&grid==1){
   auto& t=textures.at(0);
   for(unsigned i=0;i<n;i++){
    const auto& r=rects[i];
    D3D11_BOX box={UINT(r.left),UINT(r.top),0,UINT(r.right),UINT(r.bottom),1};
    ctx->CopySubresourceRegion(back.Get(),0,box.left,box.top,0,t.pixels.Get(),0,&box);
   }
   return;
  }
  ctx->OMSetRenderTargets(1,display.GetAddressOf(),nullptr);
  const auto& screen=textures.at(0);
  D3D11_VIEWPORT vp={0,0,float(screen.w),float(screen.h),0,1};ctx->RSSetViewports(1,&vp);
  ctx->OMSetBlendState(nullptr,nullptr,~0u);activeBlend=~0u;
  ctx->IASetInputLayout(nullptr);
  ctx->VSSetShader(screenVS.Get(),nullptr,0);
  ctx->PSSetShader(resolvePS.Get(),nullptr,0);
  ctx->PSSetShaderResources(grid>1?24:22,1,retainedView.GetAddressOf());
  for(unsigned i=0;i<n;i++){
   ctx->RSSetScissorRects(1,rects+i);ctx->Draw(3,0);
  }
  ID3D11ShaderResourceView* empty=nullptr;
  ctx->PSSetShaderResources(grid>1?24:22,1,&empty);
  ctx->OMSetRenderTargets(0,nullptr,nullptr);
  ctx->IASetInputLayout(layout.Get());
  ctx->VSSetShader(vs.Get(),nullptr,0);
  ctx->PSSetShader(boundPS,nullptr,0);
  resolves++;
 }
 void snapshot(){
  auto& t=textures.at(0);D3D11_TEXTURE2D_DESC desc={};back->GetDesc(&desc);
  desc.Usage=D3D11_USAGE_STAGING;desc.BindFlags=0;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;desc.MiscFlags=0;
  ComPtr<ID3D11Texture2D> staging;check(d->CreateTexture2D(&desc,nullptr,&staging));
  ctx->CopyResource(staging.Get(),back.Get());D3D11_MAPPED_SUBRESOURCE m={};
  check(ctx->Map(staging.Get(),0,D3D11_MAP_READ,0,&m));
  vector<unsigned char> data(4ull*t.w*t.h);
  for(unsigned y=0;y<t.h;y++)memcpy(data.data()+4ull*t.w*y,(char*)m.pData+size_t(y)*m.RowPitch,4ull*t.w);
  ctx->Unmap(staging.Get(),0);lock_guard<mutex> g(lock);shot.swap(data);
 }
 void execute(const vector<float>& data,GpuClock* timer){
  size_t off=0;
  GpuClock::Slot* sample=nullptr;
  bool started=false;
  auto take=[&](size_t n){require(n<=data.size()-off);auto p=data.data()+off;off+=n;return p;};
  auto number=[&](){float v=*take(1);require(v>=0&&v<16777216&&floorf(v)==v);return unsigned(v);};
  auto start=chrono::steady_clock::now();
  bool changed=false,whole=false;
  RECT rects[6];unsigned dirtyCount=0,dirtyPixels=0;
  while(off<data.size()){
   unsigned op=number();
   if(op!=4&&op!=11&&op!=12)flush();
   if(op==1||op==13){
    unsigned id=number(),x=number(),y=number();require(x<=8192&&y<=8192);
    // Mutable uploads (13) can use exact packing, but never lossy BC7.
    create(id,x,y,take(size_t(x)*y),false,op==1);
   }else if(op==10){
    // Lazily allocate one page for many padded game sprites.
    unsigned id=number(),left=number(),top=number(),x=number(),y=number();
    require(id&&x&&y&&left+x<=1024&&top+y<=1024);
    auto pixels=take(size_t(x)*y);
    if(!textures.count(id))create(id,1024,1024,nullptr,true);
    auto& page=textures.at(id);require(page.page);
    D3D11_BOX box={left,top,0,left+x,top+y,1};
    ctx->UpdateSubresource(page.pixels.Get(),0,&box,pixels,x*4,0);
   }else if(op==2){
    unsigned id=number();require(id);erase(id);
   }else if(op==3||op==8){
    // Exclude texture uploads preceding the first target. One interval
    // covers all layers, dirty regions and the final transfer, not Present.
    if(timer&&!started){sample=timer->begin(d.Get(),ctx.Get(),calls);started=true;}
    current=number();w=*take(1);h=*take(1);require(w>0&&h>0&&w<100000&&h<100000);
    unsigned x=number(),y=number(),clear=number();
    unsigned left=0,top=0,tw=x,th=y;
    if(op==8){
     left=number();top=number();tw=number();th=number();
     require(current&&clear==1&&x<=8192&&y<=8192&&tw&&th&&left%16==0&&top%16==0&&left+tw<=x&&top+th<=y);
    }
    if(current&&(!textures.count(current)||textures.at(current).w!=tw||textures.at(current).h!=th))create(current,tw,th,nullptr);
    // An uploaded source can subsequently become a render destination.
    // Preserve its contents for incremental draws, but never repurpose atlas pages.
    if(current&&!textures.at(current).target)promote(current,tw,th,clear!=1);
    auto& t=textures.at(current);require(t.target.Get()!=nullptr);
    if(current){
     if(op==8||t.coverage.width)previousLayers.clear();
     savedBytes-=savings(t);t.coverage=Coverage{};
     if(op==8){auto& c=t.coverage;c.x=left;c.y=top;c.width=x;c.height=y;savedBytes+=savings(t);}
    }else changed=changed||clear!=0;
    ID3D11ShaderResourceView* empty[22]={};ctx->PSSetShaderResources(0,22,empty);
    ctx->OMSetRenderTargets(1,t.target.GetAddressOf(),nullptr);
    D3D11_VIEWPORT vp={-float(left),-float(top),float(current?x:t.w*grid),float(current?y:t.h*grid),0,1};ctx->RSSetViewports(1,&vp);
    D3D11_RECT rect={0,0,LONG(t.w),LONG(t.h)};
    FLOAT color[]={0,0,0,current?0.f:1.f};
    if(clear==2){
     require(!current);
     rect={LONG(number()),LONG(number()),LONG(number()),LONG(number())};
     require(rect.left>=0&&rect.top>=0&&rect.left<rect.right&&rect.top<rect.bottom&&rect.right<=LONG(t.w)&&rect.bottom<=LONG(t.h));
    }
    if(!current){
     if(clear==2&&dirtyCount<6){
      rects[dirtyCount++]=rect;
      dirtyPixels+=unsigned((rect.right-rect.left)*(rect.bottom-rect.top));
     }else whole=true;
    }
    auto physical=rect;
    if(!current&&grid>1)physical={rect.left*LONG(grid),rect.top*LONG(grid),rect.right*LONG(grid),rect.bottom*LONG(grid)};
    if(clear==2)ctx1->ClearView(t.target.Get(),color,&physical,1);
    else if(clear)ctx->ClearRenderTargetView(t.target.Get(),color);
    ctx->RSSetScissorRects(1,&physical);
    if(!current)plan(data,off,rect);
   }else if(op==9){
    require(current&&textures.at(current).coverage.width);
    ctx->OMSetRenderTargets(0,nullptr,nullptr);
    try{measure(textures.at(current));}catch(const runtime_error&){
     textures.at(current).coverage.readback.Reset();summarize.Reset();mapFailures++;
    }
   }else if(op==7){
    require(maskCount<4);
    masks[maskCount]=number();auto target=mappings+16*maskCount++;
    memcpy(target,take(16),16*sizeof(float));for(int j=0;j<16;j++)require(isfinite(target[j]));
    target[0]*=w;target[1]*=h;target[4]*=w;target[5]*=h;
   }else if(op==4||op==11||op==12){
    const size_t offset=off-1;
    Key k={};k.id=number();require(k.id&&k.id!=current);
    Instance item;auto v=item.v;
    if(op==4){
     k.blend=number();k.sampler=number();k.light=number();k.fog=number();
     require(k.blend<4&&k.sampler<2);
     memcpy(v,take(28),sizeof(Instance));
    }else{
     unsigned flags=number();require(flags<16);
     k.blend=flags&3;k.sampler=(flags>>2)&1;
     auto box=take(4);
     v[0]=v[4]=box[0];v[1]=v[3]=box[1];v[2]=v[6]=box[2];v[5]=v[7]=box[3];
     if(op==11){memcpy(v+8,take(4),4*sizeof(float));v[23]=*take(1);require(v[23]>=0);}
     else{v[8]=v[9]=v[23]=0;v[10]=v[11]=1;}
     memcpy(v+12,take(4),4*sizeof(float));
     v[16]=v[17]=0;v[18]=w;v[19]=h;
     v[20]=float(flags>>3);v[21]=v[24]=0;v[22]=v[25]=v[26]=v[27]=1;
    }
    k.fine=samplePortrait&&!current&&(v[23]==-1||v[23]==-2)&&textures.at(k.id).coverage.width;
    if(k.fine!=key.fine||k.blend!=key.blend||k.light!=key.light||k.fog!=key.fog||batch.size()==limit)flush();
    unsigned slot=0;while(slot<count&&bound[slot]!=k.id)slot++;
    if(slot==16){flush();slot=0;}
    if(slot==count)bound[count++]=k.id;
    key=k;
    for(unsigned j=0;j<28;j++)if(!isfinite(v[j]))throw runtime_error("Invalid instance field "+to_string(j));
    v[20]+=float(2*(slot+(k.sampler?0:16)));
    for(int j:{0,2,4,6,16,18}){v[j]/=w;v[j+1]/=h;}
    const auto& texture=textures.at(k.id);
    if(texture.white)v[20]=64;
    // The lower 7 bits contain premultiplication and sampler slot (or white).
    v[20]+=float((unsigned(texture.channels)<<7)|(channelsOf(k.light)<<9)|(channelsOf(k.fog)<<11));
    if(v[23]<0&&(!texture.coverage.width||current))v[23]=0;
    if(op==4)plain=plain&&v[16]==0&&v[17]==0&&v[18]==1&&v[19]==1&&v[21]==0&&
                      v[22]==1&&v[23]>=0&&v[24]==0&&v[25]==1&&v[26]==1&&v[27]==1;
    if(!current)changed=true;
    emit(item,texture,offset);
    if(maskCount)flush();
   }else if(op==5||op==6){
    require(!current&&off==data.size());
    ctx->OMSetRenderTargets(0,nullptr,nullptr);
    bool redraw=refresh.exchange(false);
    if(op==6&&!changed&&!redraw&&!capture.load()){
     unchanged++;submitUs+=chrono::duration_cast<chrono::microseconds>(chrono::steady_clock::now()-start).count();
     continue;
    }
    const bool snap=capture.exchange(false);
    const auto& t=textures.at(0);
    const unsigned area=t.w*t.h;
    bool partial=chain&&frames.load()&&!whole&&!redraw&&!snap&&dirtyCount&&dirtyPixels<area/4;
    if(partial)transferRects(rects,dirtyCount);else transferFull();
    if(timer){timer->finish(ctx.Get(),sample,calls,true);started=false;}
    submitUs+=chrono::duration_cast<chrono::microseconds>(chrono::steady_clock::now()-start).count();
    if(snap)snapshot();
    HRESULT status=S_OK;
    if(partial){
     DXGI_PRESENT_PARAMETERS p={dirtyCount,rects,nullptr,nullptr};
     status=chain->Present1(0,0,&p);
     if(FAILED(status)){
      // Some drivers reject dirty rectangles. Keep the original full
      // presentation path available for the rest of the session.
      partial=false;chain.Reset();partialFallbacks++;transferFull();
     }else partialPresents++;
    }
    if(!partial)status=swap->Present(0,0);
    check(status);presentPixels+=partial?dirtyPixels:area;
    if(status==DXGI_STATUS_OCCLUDED)refresh=true;
    frames++;
   }else throw runtime_error("Unknown KD11 opcode");
  }
  flush();
  if(started)timer->finish(ctx.Get(),sample,calls,false);
 }
 void run(){
  try{
   GpuClock timer;
   UINT64 session=0;
   for(;;){
    vector<float> data;
    bool enabled,reset;
    {unique_lock<mutex> g(lock);ready.wait(g,[&]{return stop||!queue.empty()||pollResults;});
     if(stop)return;
     if(!queue.empty()){data.swap(queue.front());queue.pop_front();}
     pollResults=false;enabled=gpuStats.enabled==1;
     reset=session!=timingSession;session=timingSession;}
    if(reset){timer=GpuClock{};timer.totals.enabled=enabled;}
    if(enabled)timer.poll(ctx.Get());
    if(!data.empty())execute(data,enabled?&timer:nullptr);
    if(enabled){
     lock_guard<mutex> g(lock);
     if(session==timingSession)gpuStats=timer.totals;
    }
    if(data.empty())continue;
    if(data.capacity()<=65536){
     lock_guard<mutex> g(lock);
     for(auto& slot:recycle)if(!slot.capacity()){slot.swap(data);break;}
    }
    pending--;
   }
  }catch(const exception& ex){lock_guard<mutex> g(lock);error=ex.what();stop=true;}
 }
 ~Engine(){
  {lock_guard<mutex> g(lock);stop=true;}ready.notify_all();
  if(worker.joinable())worker.join();
  if(ctx){ctx->ClearState();ctx->Flush();}
  swap.Reset();if(IsWindow(hwnd))DestroyWindow(hwnd);
 }
};
static Engine* engine=nullptr;
static void cleanup(void*){delete engine;engine=nullptr;}
static napi_value call(napi_env env,napi_callback_info ci){
 try{
  napi_value a[2],out;size_t n=2;uint32_t op=0;void* data=nullptr;size_t len=0;
  require(napi_get_cb_info(env,ci,&n,a,nullptr,nullptr)==napi_ok&&n>0&&napi_get_value_uint32(env,a[0],&op)==napi_ok);
  if(n>1)require(napi_get_buffer_info(env,a[1],&data,&len)==napi_ok);
  if(op==0){
   require((len==16||len==24||len==32||len==36)&&!engine);auto v=(unsigned*)data;
   require(len!=36||v[8]<=1);
   auto e=make_unique<Engine>();e->init(*(HWND*)data,v[2],v[3],len>=24?v[4]:1,len>=24&&v[5]!=0,len>=32?v[7]:1,len==36&&v[8]);engine=e.release();
  }
  if(op==10&&n==1){
   ComPtr<IDXGIFactory1> factory;check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)));
   ComPtr<IDXGIAdapter> gpu;check(factory->EnumAdapters(0,&gpu));
   napi_create_string_utf8(env,adapterName(gpu.Get()).c_str(),NAPI_AUTO_LENGTH,&out);return out;
  }
  if(op==6){cleanup(nullptr);napi_get_undefined(env,&out);return out;}
  require(engine!=nullptr);auto& e=*engine;
  if(op==8){
   // Queue depth only. Avoid building a second statistics object per packet.
   if(e.stop){lock_guard<mutex> g(e.lock);throw runtime_error(e.error);}
   napi_create_uint32(env,e.pending.load(),&out);return out;
  }
  if(op==1){
   require(len>0&&len%4==0&&len<=128*1024*1024);
   vector<float> packet;
   if(len<=262144){
    lock_guard<mutex> g(e.lock);
    for(auto& slot:e.recycle)if(slot.capacity()>=len/4){packet.swap(slot);e.reusedBuffers++;break;}
   }
   // Copy before acquiring the queue lock, so large uploads don't block
   // the render thread from consuming commands already in flight.
   packet.assign((float*)data,(float*)data+len/4);
   {lock_guard<mutex> g(e.lock);if(e.stop)throw runtime_error(e.error);require(e.pending<16);
    e.queue.push_back(move(packet));e.pending++;}
   e.ready.notify_one();
  }else if(op==2){
   auto v=(int*)data;require(len>=16&&len%16==0&&len<=16384);
   e.refresh=true;
   SetWindowPos(e.hwnd,HWND_TOP,v[0],v[1],v[2],v[3],SWP_NOACTIVATE|SWP_SHOWWINDOW);
   HRGN area=CreateRectRgn(0,0,v[2],v[3]);
   for(size_t i=4;i<len/4;i+=4){auto hole=CreateRectRgn(v[i],v[i+1],v[i+2],v[i+3]);CombineRgn(area,area,hole,RGN_DIFF);DeleteObject(hole);}
   if(!SetWindowRgn(e.hwnd,area,TRUE))DeleteObject(area);
  }else if(op==10){
   require(len==4);
   uint32_t enable;memcpy(&enable,data,4);require(enable<=1);
   {lock_guard<mutex> g(e.lock);
    if(e.gpuStats.enabled!=int(enable)){
     e.gpuStats=GpuStats{};e.gpuStats.enabled=int(enable);e.timingSession++;e.pollResults=true;
    }}
   e.ready.notify_one();
  }else if(op==7)e.refresh=true;
  else if(op==3)e.capture=true;
  else if(op==4){
   lock_guard<mutex> g(e.lock);
   napi_create_buffer_copy(env,e.shot.size(),e.shot.empty()?nullptr:e.shot.data(),nullptr,&out);e.shot.clear();return out;
  }
  GpuStats timing;
  {lock_guard<mutex> g(e.lock);if(e.stop)throw runtime_error(e.error);
   timing=e.gpuStats;
   if(op==5&&timing.enabled==1){e.pollResults=true;e.ready.notify_one();}}
  napi_create_object(env,&out);
  auto stat=[&](const char* name,double value){napi_value val;napi_create_double(env,value,&val);napi_set_named_property(env,out,name,val);};
  stat("frames",e.frames);stat("draws",e.calls);stat("quads",e.quads);stat("pending",e.pending);
  if(op==0||op==5||op==10){
   stat("gpuTiming",timing.enabled);stat("gpuSamples",double(timing.samples));stat("gpuMs",timing.ms);
   stat("gpuDraws",double(timing.draws));stat("gpuDropped",double(timing.dropped));
  }
  stat("bc7",e.bc7);stat("bc7Supported",e.bc7Supported);stat("reusedBuffers",e.reusedBuffers);
  if(op==0){stat("msaaMask",e.msaaMask);stat("maxSide",D3D11_REQ_TEXTURE2D_U_OR_V_DIMENSION);stat("aaBytes",double(e.aaBytes));}
  stat("requestedSamples",e.requested);stat("samples",e.sampleCount);
  stat("grid",e.grid);stat("effectiveSamples",e.sampleCount*e.grid*e.grid);
  if(op==0)stat("initThread",GetCurrentThreadId());
  stat("portraitAA",e.samplePortrait);stat("portraitBatches",e.portraitBatches);stat("resolves",e.resolves);
  stat("partialPresents",e.partialPresents);stat("partialFallbacks",e.partialFallbacks);
  stat("presentPixels",double(e.presentPixels.load()));
  stat("unchanged",e.unchanged);stat("compactBytes",double(e.savedBytes.load()));
  stat("maps",e.mapsReady);stat("coverageErrors",e.mapFailures);stat("plans",e.plans);
  stat("planHits",e.planHits);stat("trimmedTexels",double(e.trimmedTexels.load()));
  stat("coveredTexels",double(e.coveredTexels.load()));stat("emptyTexels",double(e.emptyTexels.load()));
  stat("storageSaved",double(e.storageSaved.load()));stat("compactTextures",e.compactTextures);
  stat("bc7BytesSaved",double(e.bc7BytesSaved.load()));stat("bc7Textures",e.bc7Textures);
  stat("textureBytes",double(e.bytes.load()));stat("uploads",e.uploads);stat("submitMs",double(e.submitUs.load())*.001);
  napi_value name;napi_create_string_utf8(env,e.adapter.c_str(),NAPI_AUTO_LENGTH,&name);napi_set_named_property(env,out,"adapter",name);
  return out;
 }catch(const exception& ex){napi_throw_error(env,nullptr,ex.what());return nullptr;}
}
NAPI_MODULE_INIT(){
 (void)exports;napi_add_env_cleanup_hook(env,cleanup,nullptr);napi_value fn;
 napi_create_function(env,"dispatch",NAPI_AUTO_LENGTH,call,nullptr,&fn);return fn;
}
