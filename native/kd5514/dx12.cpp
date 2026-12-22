// SPDX-License-Identifier: MPL-2.0
// Native D3D12 consumer for the scene.js command stream. No D3D11 interop.
#include "win-pane.hpp"
#include <d3d12.h>
#include <dxgi1_4.h>
#include <d3dcompiler.h>
#include <wrl/client.h>
#include <node_api.h>
#include <algorithm>
#include <array>
#include <memory>
#include <unordered_map>
#include <vector>
#include <chrono>
#include "texture-storage.h"
#include "bc7.h"
#include "vulkan/packets.hpp"

namespace {
using namespace std;
using Microsoft::WRL::ComPtr;
using U=uint32_t;
using Size=uint64_t;
constexpr auto rgba=DXGI_FORMAT_R8G8B8A8_UNORM;
constexpr U tableSize=22, tableCount=4096;
constexpr char shader[]=
#include "sprite-shader.h"
;
void check(HRESULT hr) {
  if (FAILED(hr)) throw runtime_error("DX12 HRESULT "+to_string(U(hr)));
}
void ensure(bool ok,const char* msg) {if(!ok) throw runtime_error(msg);}
struct Texture {
  ComPtr<ID3D12Resource> resource;
  D3D12_RESOURCE_STATES state=D3D12_RESOURCE_STATE_COMMON;
  U w{},h{},fullW{},fullH{},x{},y{};
  DXGI_FORMAT format=rgba;
  rk::Channels channels=rk::RGBA;
  bool solid=false,atlas=false;
  bool compressed() const {return format==DXGI_FORMAT_BC7_UNORM;}
  bool packed() const {return format!=rgba||solid;}
  U stride() const {return compressed()?1:channels==rk::RGBA?4:channels==rk::GrayAlpha?2:1;}
  Size size() const {return solid?4:Size(w)*h*stride();}
  Size crop() const {return (Size(fullW)*fullH-Size(w)*h)*4;}
};
struct Chunk {
  ComPtr<ID3D12Resource> resource;
  U bytes{},used{};
  BYTE* data{};
};
struct Span {
  ID3D12Resource* resource;
  U offset;
  BYTE* data;
  D3D12_GPU_VIRTUAL_ADDRESS address() const {return resource->GetGPUVirtualAddress()+offset;}
};
// Each flight owns all descriptors, mapped data and retired resources until
// its fence completes, even if a later packet immediately reuses a texture ID.
struct Flight {
  ComPtr<ID3D12CommandAllocator> allocator;
  ComPtr<ID3D12GraphicsCommandList> list;
  ComPtr<ID3D12DescriptorHeap> views;
  vector<Chunk> chunks;
  vector<ComPtr<ID3D12Resource>> retired;
  U tables{};
  Size fence{};
};
struct Batch {
  U blend{},light{},fog{},ids[16]{},count{},masks[4]{};
  float constants[64]{};
  bool simple=true;
};
struct Quad {float v[28];};
class Renderer {
  rk::Pane pane;
  ComPtr<ID3D12Device> dev;
  ComPtr<ID3D12CommandQueue> queue;
  ComPtr<IDXGISwapChain3> swap;
  ComPtr<ID3D12Fence> fence;
  ComPtr<ID3D12RootSignature> root;
  ComPtr<ID3D12PipelineState> pipelines[2][2][5];
  ComPtr<ID3D12DescriptorHeap> rtv;
  Flight flights[2];
  Flight* slot=nullptr;
  ID3D12GraphicsCommandList* cmd=nullptr;
  Size submitted=0;
  U step{},samples=1,mask=1,requested=1;
  bool bc7=false,bc7Supported=false,changed=true,show=false;
  char adapter[512]{};
  unordered_map<U,Texture> textures;
  Texture ms;
  Texture* dest=nullptr;
  Batch batch{};
  vector<Quad> quads;
  Size spriteDraws=0;
  Size frames=0,draws=0,instances=0,unchanged=0,partials=0,uploads=0,waits=0;
  Size textureBytes=0,compactBytes=0,storageSaved=0,compactTextures=0,bc7BytesSaved=0,bc7Textures=0;
  double submitMs=0;

  void wait(Size value) {
    if(fence->GetCompletedValue()<value){
      ++waits;
      check(fence->SetEventOnCompletion(value,nullptr));
    }
    if(fence->GetCompletedValue()==UINT64_MAX) check(dev->GetDeviceRemovedReason());
  }
  void start() {
    if(cmd) return;
    slot=&flights[submitted%2];
    wait(slot->fence);
    slot->retired.clear();
    // Keep only the regular staging arena after large loading-screen uploads.
    if(slot->chunks.size()>1) slot->chunks.resize(1);
    if(!slot->chunks.empty()){
      if(slot->chunks[0].bytes>4u<<20) slot->chunks.clear();
      else slot->chunks[0].used=0;
    }
    slot->tables=0;
    check(slot->allocator->Reset());
    cmd=slot->list.Get();
    check(cmd->Reset(slot->allocator.Get(),nullptr));
    cmd->SetGraphicsRootSignature(root.Get());
    auto heap=slot->views.Get();
    cmd->SetDescriptorHeaps(1,&heap);
    cmd->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
  }
  void submit() {
    if(!cmd) return;
    check(cmd->Close());
    ID3D12CommandList* lists[]={cmd};
    queue->ExecuteCommandLists(1,lists);
    check(queue->Signal(fence.Get(),++submitted));
    slot->fence=submitted;
    cmd=nullptr;
    if(show&&swap) check(swap->Present(0,0));
    show=false;
  }
  ComPtr<ID3D12Resource> buffer(U size,bool read=false) {
    D3D12_RESOURCE_DESC d{};
    d.Dimension=D3D12_RESOURCE_DIMENSION_BUFFER;d.Width=size;
    d.Height=1;d.DepthOrArraySize=d.MipLevels=1;d.SampleDesc.Count=1;
    d.Layout=D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
    D3D12_HEAP_PROPERTIES hp{};
    hp.Type=read?D3D12_HEAP_TYPE_READBACK:D3D12_HEAP_TYPE_UPLOAD;
    ComPtr<ID3D12Resource> b;
    check(dev->CreateCommittedResource(&hp,D3D12_HEAP_FLAG_NONE,&d,
      read?D3D12_RESOURCE_STATE_COPY_DEST:D3D12_RESOURCE_STATE_GENERIC_READ,nullptr,IID_PPV_ARGS(&b)));
    return b;
  }
  Span reserve(U bytes,U alignment) {
    auto &chunks=slot->chunks;
    U off=chunks.empty()?0:(chunks.back().used+alignment-1)&~(alignment-1);
    if(chunks.empty()||off+bytes>chunks.back().bytes){
      Chunk c;
      c.bytes=max(bytes,2u<<20);
      c.resource=buffer(c.bytes);
      D3D12_RANGE empty{};
      check(c.resource->Map(0,&empty,reinterpret_cast<void**>(&c.data)));
      chunks.push_back(move(c));
      off=0;
    }
    auto &c=chunks.back();
    c.used=off+bytes;
    return {c.resource.Get(),off,c.data+off};
  }
  void barrier(ID3D12Resource* r,D3D12_RESOURCE_STATES from,D3D12_RESOURCE_STATES to) {
    if(from==to)return;
    D3D12_RESOURCE_BARRIER b{};
    b.Type=D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
    b.Transition={r,D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,from,to};
    cmd->ResourceBarrier(1,&b);
  }
  void transition(Texture& t,D3D12_RESOURCE_STATES to) {
    barrier(t.resource.Get(),t.state,to);
    t.state=to;
  }
  void make(Texture& t,U w,U h,U n,bool screen) {
    t.w=t.fullW=w;t.h=t.fullH=h;
    D3D12_RESOURCE_DESC d{};
    d.Dimension=D3D12_RESOURCE_DIMENSION_TEXTURE2D;
    d.Width=t.solid?1:w;d.Height=t.solid?1:h;
    d.DepthOrArraySize=d.MipLevels=1;
    d.Format=t.format;d.SampleDesc.Count=n;
    if(!t.packed())d.Flags=D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
    D3D12_HEAP_PROPERTIES hp{};hp.Type=D3D12_HEAP_TYPE_DEFAULT;
    D3D12_CLEAR_VALUE clear{};
    clear.Format=rgba;clear.Color[3]=screen?1.f:0.f;
    check(dev->CreateCommittedResource(&hp,D3D12_HEAP_FLAG_NONE,&d,t.state,
      t.packed()?nullptr:&clear,IID_PPV_ARGS(&t.resource)));
  }
  Texture& create(U id,U w,U h,rk::Channels channels=rk::RGBA,bool solid=false,bool compress=false){
    if(textures.count(id))erase(id);
    auto &t=textures[id];
    t.channels=channels;t.solid=solid;
    t.format=compress?DXGI_FORMAT_BC7_UNORM:channels==rk::RGBA?rgba:
      channels==rk::GrayAlpha?DXGI_FORMAT_R8G8_UNORM:DXGI_FORMAT_R8_UNORM;
    make(t,w,h,1,id==0);
    textureBytes+=t.size();
    if(compress){bc7BytesSaved+=Size(w)*h*3;++bc7Textures;}
    else if(t.packed()){storageSaved+=Size(w)*h*4-t.size();++compactTextures;}
    return t;
  }
  void copy(Texture& t,U x,U y,U w,U h,const void* pixels) {
    start();
    const U rows=t.compressed()?h/4:h;
    const U row=t.compressed()?w*4:w*t.stride();
    const U pitch=(row+255)&~255u;
    auto data=reserve(rows*pitch,512);
    for(U i=0;i<rows;++i)memcpy(data.data+i*pitch,static_cast<const BYTE*>(pixels)+i*row,row);
    transition(t,D3D12_RESOURCE_STATE_COPY_DEST);
    D3D12_TEXTURE_COPY_LOCATION from{},to{};
    from.pResource=data.resource;from.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    from.PlacedFootprint={data.offset,{t.format,w,h,1,pitch}};
    to.pResource=t.resource.Get();
    cmd->CopyTextureRegion(&to,x,y,0,&from,nullptr);
    ++uploads;
  }
  void initPipeline(){
    D3D12_DESCRIPTOR_RANGE range{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,tableSize,0,0,0};
    D3D12_ROOT_PARAMETER params[2]{};
    params[0].ParameterType=D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
    params[0].DescriptorTable={1,&range};
    params[1].ParameterType=D3D12_ROOT_PARAMETER_TYPE_CBV;
    for(auto& p:params)p.ShaderVisibility=D3D12_SHADER_VISIBILITY_PIXEL;
    D3D12_STATIC_SAMPLER_DESC samplers[2]{};
    for(U i=0;i<2;i++){
      auto& s=samplers[i];
      s.Filter=i?D3D12_FILTER_MIN_MAG_MIP_POINT:D3D12_FILTER_MIN_MAG_MIP_LINEAR;
      s.AddressU=s.AddressV=s.AddressW=D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
      s.MaxAnisotropy=1;s.ComparisonFunc=D3D12_COMPARISON_FUNC_ALWAYS;
      s.ShaderRegister=i;s.ShaderVisibility=D3D12_SHADER_VISIBILITY_PIXEL;
    }
    D3D12_ROOT_SIGNATURE_DESC desc{2,params,2,samplers,D3D12_ROOT_SIGNATURE_FLAG_ALLOW_INPUT_ASSEMBLER_INPUT_LAYOUT};
    ComPtr<ID3DBlob> data,errors;
    check(D3D12SerializeRootSignature(&desc,D3D_ROOT_SIGNATURE_VERSION_1,&data,&errors));
    check(dev->CreateRootSignature(0,data->GetBufferPointer(),data->GetBufferSize(),IID_PPV_ARGS(&root)));
    auto compile=[](const char* name,const char* profile){
      ComPtr<ID3DBlob> code,err;
      auto hr=D3DCompile(shader,sizeof(shader)-1,"sprite",nullptr,nullptr,name,profile,
                         D3DCOMPILE_OPTIMIZATION_LEVEL3,0,&code,&err);
      if(FAILED(hr)&&err) throw runtime_error(static_cast<const char*>(err->GetBufferPointer()));
      check(hr);return code;
    };
    auto vs=compile("vs","vs_5_0"),ps=compile("ps","ps_5_0"),sprite=compile("spritePS","ps_5_0");
    D3D12_INPUT_ELEMENT_DESC fields[7]{};
    for(U i=0;i<7;i++)fields[i]={"TEXCOORD",i,DXGI_FORMAT_R32G32B32A32_FLOAT,0,16*i,D3D12_INPUT_CLASSIFICATION_PER_INSTANCE_DATA,1};
    D3D12_GRAPHICS_PIPELINE_STATE_DESC d{};
    d.pRootSignature=root.Get();d.InputLayout={fields,7};
    d.VS={vs->GetBufferPointer(),vs->GetBufferSize()};

    d.SampleMask=UINT_MAX;
    d.RasterizerState.FillMode=D3D12_FILL_MODE_SOLID;
    d.RasterizerState.CullMode=D3D12_CULL_MODE_NONE;
    d.RasterizerState.DepthClipEnable=TRUE;
    d.DepthStencilState.DepthFunc=D3D12_COMPARISON_FUNC_ALWAYS;
    d.PrimitiveTopologyType=D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
    d.NumRenderTargets=1;d.RTVFormats[0]=rgba;
    for(U aa=0;aa<=(samples>1?1u:0u);aa++){
      d.SampleDesc.Count=aa?samples:1;
      d.RasterizerState.MultisampleEnable=aa!=0;
      for(U i=0;i<5;i++){
        auto& b=d.BlendState.RenderTarget[0];
        b.BlendEnable=i!=4;
        b.SrcBlend=i==2?D3D12_BLEND_DEST_COLOR:D3D12_BLEND_ONE;
        b.DestBlend=i==1?D3D12_BLEND_ONE:i==3?D3D12_BLEND_INV_SRC_COLOR:D3D12_BLEND_INV_SRC_ALPHA;
        b.SrcBlendAlpha=D3D12_BLEND_ONE;b.DestBlendAlpha=D3D12_BLEND_INV_SRC_ALPHA;
        b.BlendOp=b.BlendOpAlpha=D3D12_BLEND_OP_ADD;b.RenderTargetWriteMask=15;
        for(U k=0;k<2;k++){
          auto& pixel=k?sprite:ps;
          d.PS={pixel->GetBufferPointer(),pixel->GetBufferSize()};
          check(dev->CreateGraphicsPipelineState(&d,IID_PPV_ARGS(&pipelines[aa][k][i])));
        }
      }
    }
  }
  D3D12_RECT region{};
  void bind(){
    transition(*dest,D3D12_RESOURCE_STATE_RENDER_TARGET);
    auto handle=rtv->GetCPUDescriptorHandleForHeapStart();
    dev->CreateRenderTargetView(dest->resource.Get(),nullptr,handle);
    cmd->OMSetRenderTargets(1,&handle,FALSE,nullptr);
    // Layer vertices are in the original canvas, even when only an offset
    // subrectangle has physical storage. Scissor in the smaller texture.
    D3D12_VIEWPORT viewport{-float(dest->x),-float(dest->y),float(dest->fullW),float(dest->fullH),0,1};
    cmd->RSSetViewports(1,&viewport);
    cmd->RSSetScissorRects(1,&region);
  }
  void clearTarget(bool opaque){
    float color[4]={0,0,0,opaque?1.f:0.f};
    cmd->ClearRenderTargetView(rtv->GetCPUDescriptorHandleForHeapStart(),color,1,&region);
    if(opaque)changed=true;
  }
  void flush(){
    if(quads.empty())return;
    start();
    if(slot->tables==tableCount){submit();start();bind();}
    const U offset=slot->tables++*tableSize*step;
    auto cpu=slot->views->GetCPUDescriptorHandleForHeapStart();
    auto gpu=slot->views->GetGPUDescriptorHandleForHeapStart();
    cpu.ptr+=offset;gpu.ptr+=offset;
    // All entries must be initialized even on Tier 1 hardware.
    D3D12_SHADER_RESOURCE_VIEW_DESC nullView{};
    nullView.Format=rgba;nullView.ViewDimension=D3D12_SRV_DIMENSION_TEXTURE2D;
    nullView.Shader4ComponentMapping=D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
    nullView.Texture2D.MipLevels=1;
    for(U i=0;i<tableSize;i++){
      U id=i<16?batch.ids[i]:i==16?batch.light:i==17?batch.fog:batch.masks[i-18];
      if(id){
        auto &t=textures.at(id);
        ensure(&t!=dest,"Recursive DX12 texture reference");
        transition(t,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        dev->CreateShaderResourceView(t.resource.Get(),nullptr,cpu);
      }else dev->CreateShaderResourceView(nullptr,&nullView,cpu);
      cpu.ptr+=step;
    }
    auto cb=reserve(256,256);
    memcpy(cb.data,batch.constants,256);
    U bytes=U(quads.size()*sizeof(Quad));
    auto vb=reserve(bytes,16);
    memcpy(vb.data,quads.data(),bytes);
    D3D12_VERTEX_BUFFER_VIEW view{vb.address(),bytes,sizeof(Quad)};
    cmd->IASetVertexBuffers(0,1,&view);
    cmd->SetGraphicsRootDescriptorTable(0,gpu);
    cmd->SetGraphicsRootConstantBufferView(1,cb.address());
    cmd->SetPipelineState(pipelines[dest==&ms][batch.simple][batch.blend].Get());
    if(batch.simple)++spriteDraws;
    cmd->DrawInstanced(4,U(quads.size()),0,0);
    ++draws;instances+=quads.size();
    quads.clear();batch={};
    if(dest==&ms||dest==&textures.at(0))changed=true;
  }
  void promote(U id){
    const U temp=0xfffffffeu;
    auto& t=textures.at(id);
    dest=&create(temp,t.w,t.h);
    region={0,0,LONG(t.w),LONG(t.h)};
    bind();
    U ids[4]{};float maps[64]{};
    float v[]={0,0,1,0,0,1,1,1,0,0,1,1,1,1,1,1,0,0,1,1,0,0,1,0,0,1,1,1};
    draw(id,4,false,0,0,ids,maps,v);
    flush();dest=nullptr;
    erase(id);
    auto item=textures.extract(temp);item.key()=id;textures.insert(move(item));
  }
public:
  ~Renderer(){
    if(queue&&fence&&submitted){
      try{wait(submitted);}catch(...){}
    }
    swap.Reset();
  }
  void init(uintptr_t parent,U w,U h,U n,bool useBC7){
    ensure(w&&h&&w<=8192&&h<=8192&&n&&n<=32&&!(n&(n-1)),"Invalid DX12 dimensions or samples");
    ComPtr<IDXGIFactory4> factory;
    check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)));
    check(D3D12CreateDevice(nullptr,D3D_FEATURE_LEVEL_11_0,IID_PPV_ARGS(&dev)));
    ComPtr<IDXGIAdapter1> gpu;
    check(factory->EnumAdapterByLuid(dev->GetAdapterLuid(),IID_PPV_ARGS(&gpu)));
    DXGI_ADAPTER_DESC1 info{};check(gpu->GetDesc1(&info));
    WideCharToMultiByte(CP_UTF8,0,info.Description,-1,adapter,sizeof(adapter),nullptr,nullptr);
    D3D12_COMMAND_QUEUE_DESC q{};
    check(dev->CreateCommandQueue(&q,IID_PPV_ARGS(&queue)));
    check(dev->CreateFence(0,D3D12_FENCE_FLAG_NONE,IID_PPV_ARGS(&fence)));
    if(parent){
      pane.open(parent,L"RKD3D12View");
      DXGI_SWAP_CHAIN_DESC1 d{};
      d.Width=w;d.Height=h;d.Format=rgba;d.SampleDesc.Count=1;
      d.BufferCount=2;d.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;
      d.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;d.Scaling=DXGI_SCALING_STRETCH;
      ComPtr<IDXGISwapChain1> sc;
      check(factory->CreateSwapChainForHwnd(queue.Get(),pane.child,&d,nullptr,nullptr,&sc));
      check(sc.As(&swap));
      factory->MakeWindowAssociation(pane.child,DXGI_MWA_NO_ALT_ENTER);
    }
    for(U i=2;i<=32;i*=2){
      D3D12_FEATURE_DATA_MULTISAMPLE_QUALITY_LEVELS level{rgba,i};
      if(SUCCEEDED(dev->CheckFeatureSupport(D3D12_FEATURE_MULTISAMPLE_QUALITY_LEVELS,&level,sizeof(level)))&&level.NumQualityLevels)
        mask|=i;
    }
    requested=n;
    while(n>1&&(!(mask&n)||Size(w)*h*4*n>(512ull<<20)))n/=2;
    samples=n;
    D3D12_FEATURE_DATA_FORMAT_SUPPORT bc{DXGI_FORMAT_BC7_UNORM};
    bc7Supported=SUCCEEDED(dev->CheckFeatureSupport(D3D12_FEATURE_FORMAT_SUPPORT,&bc,sizeof(bc)))&&
      (bc.Support1&D3D12_FORMAT_SUPPORT1_SHADER_SAMPLE);
    bc7=bc7Supported&&useBC7;
    step=dev->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
    D3D12_DESCRIPTOR_HEAP_DESC heap{D3D12_DESCRIPTOR_HEAP_TYPE_RTV,1};
    check(dev->CreateDescriptorHeap(&heap,IID_PPV_ARGS(&rtv)));
    heap={D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV,tableSize*tableCount,D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE};
    for(auto& f:flights){
      check(dev->CreateDescriptorHeap(&heap,IID_PPV_ARGS(&f.views)));
      check(dev->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT,IID_PPV_ARGS(&f.allocator)));
      check(dev->CreateCommandList(0,D3D12_COMMAND_LIST_TYPE_DIRECT,f.allocator.Get(),nullptr,IID_PPV_ARGS(&f.list)));
      check(f.list->Close());
    }
    initPipeline();
    create(0,w,h);
    if(samples>1)make(ms,w,h,samples,true);
  }
  void erase(U id){
    flush();
    auto it=textures.find(id);
    if(it==textures.end())return;
    auto& t=it->second;
    ensure(&t!=dest,"Cannot release active DX12 target");
    start();
    textureBytes-=t.size();compactBytes-=t.crop();
    if(t.compressed()){bc7BytesSaved-=Size(t.w)*t.h*3;--bc7Textures;}
    else if(t.packed()){storageSaved-=Size(t.w)*t.h*4-t.size();--compactTextures;}
    slot->retired.push_back(move(t.resource));
    textures.erase(it);
  }
  void upload(U id,U w,U h,const void* pixels,bool dynamic){
    flush();
    auto pack=rk::packUpload(pixels,Size(w)*h);
    bool compress=bc7&&!dynamic&&!pack.solid&&pack.channels==rk::RGBA&&rkbc7::encode(w,h,pixels,pack.data);
    auto it=textures.find(id);
    bool reuse=it!=textures.end()&&!it->second.atlas&&!it->second.crop()&&it->second.w==w&&it->second.h==h&&
      it->second.channels==pack.channels&&it->second.solid==pack.solid&&it->second.compressed()==compress;
    auto& t=reuse?it->second:create(id,w,h,pack.channels,pack.solid,compress);
    copy(t,0,0,t.solid?1:w,t.solid?1:h,compress||pack.channels!=rk::RGBA?pack.data.data():pixels);
  }
  void page(U id,U x,U y,U w,U h,const void* pixels){
    flush();
    if(!textures.count(id)){
      auto &t=create(id,1024,1024);t.atlas=true;
      auto prior=dest;auto old=region;
      dest=&t;region={0,0,1024,1024};start();bind();clearTarget(false);
      dest=prior;region=old;
      if(dest)bind();
    }
    auto &t=textures.at(id);
    ensure(t.atlas,"Expected DX12 atlas");
    copy(t,x,y,w,h,pixels);
  }
  void target(U id,U w,U h,U clear,const float* rect,U x,U y,U cw,U ch){
    flush();dest=nullptr;
    auto it=textures.find(id);
    bool fresh=id&&(it==textures.end()||it->second.w!=cw||it->second.h!=ch);
    if(fresh)create(id,cw,ch);
    else if(id&&it->second.packed()){
      if(clear)create(id,cw,ch);
      else {start();promote(id);}
    }
    dest=!id&&samples>1?&ms:&textures.at(id);
    ensure(!dest->atlas,"Cannot render into an atlas");
    if(id){
      compactBytes-=dest->crop();
      dest->fullW=w;dest->fullH=h;dest->x=x;dest->y=y;
      compactBytes+=dest->crop();
    }
    region={0,0,LONG(dest->w),LONG(dest->h)};
    if(rect){
      ensure(rect[2]<=dest->w&&rect[3]<=dest->h,"DX12 scissor outside output");
      region={LONG(rect[0]),LONG(rect[1]),LONG(rect[2]),LONG(rect[3])};
      ++partials;
    }
    if(clear||fresh){start();bind();clearTarget(!id);}
  }
  void draw(U src,U blend,bool linear,U light,U fog,const U* masks,const float* maps,const float* input){
    ensure(dest!=nullptr,"Missing DX12 render target");
    if(!quads.empty()&&(batch.blend!=blend||batch.light!=light||batch.fog!=fog||
       batch.masks[0]||masks[0]||quads.size()>=16384))flush();
    U index=0;
    while(index<batch.count&&batch.ids[index]!=src)++index;
    if(index==16){flush();index=0;}
    if(quads.empty()){
      start();bind();
      batch.blend=blend;batch.light=light;batch.fog=fog;
      if(masks[0]){
        memcpy(batch.masks,masks,sizeof(batch.masks));
        memcpy(batch.constants,maps,sizeof(batch.constants));
        for(U i=0;i<4&&masks[i];i++)
          batch.constants[16*i+7]+=float(2*textures.at(masks[i]).channels);
      }
    }
    if(index==batch.count)batch.ids[batch.count++]=src;
    auto &t=textures.at(src);
    auto &q=quads.emplace_back();
    memcpy(q.v,input,sizeof(q.v));
    auto v=q.v;
    v[20]+=float(2*(index+(linear?0:16))+(U(t.channels)<<7));
    if(light)v[20]+=float(U(textures.at(light).channels)<<9);
    if(fog)v[20]+=float(U(textures.at(fog).channels)<<11);
    if(t.crop()){
      if((dest==&ms||dest==&textures.at(0))&&v[23]<0&&v[0]!=v[2]&&v[1]!=v[5]&&
         v[8]==0&&v[9]==0&&v[10]==1&&v[11]==1){
        const float dx=(v[2]-v[0])/t.fullW,dy=(v[5]-v[1])/t.fullH;
        v[0]=v[4]=v[0]+t.x*dx;v[1]=v[3]=v[1]+t.y*dy;
        v[2]=v[6]=v[0]+t.w*dx;v[5]=v[7]=v[1]+t.h*dy;
      }else{
        for(int i:{8,10})v[i]=(v[i]*t.fullW-t.x)/t.w;
        for(int i:{9,11})v[i]=(v[i]*t.fullH-t.y)/t.h;
      }
    }
    batch.simple=batch.simple&&!light&&!fog&&!masks[0]&&!v[16]&&!v[17]&&v[18]==1&&v[19]==1&&
      !v[21]&&v[22]==1&&!v[24]&&v[25]==1&&v[26]==1&&v[27]==1;
    if(v[23]<0)v[23]=0; // portrait UVs already remapped above
  }
  void resolve(){
    if(samples==1)return;
    auto& out=textures.at(0);
    transition(ms,D3D12_RESOURCE_STATE_RESOLVE_SOURCE);
    transition(out,D3D12_RESOURCE_STATE_RESOLVE_DEST);
    cmd->ResolveSubresource(out.resource.Get(),0,ms.resource.Get(),0,rgba);
  }
  void present(bool force){
    flush();
    if(!changed&&!force){++unchanged;return;}
    start();resolve();
    if(swap){
      auto& out=textures.at(0);
      transition(out,D3D12_RESOURCE_STATE_COPY_SOURCE);
      ComPtr<ID3D12Resource> back;
      check(swap->GetBuffer(swap->GetCurrentBackBufferIndex(),IID_PPV_ARGS(&back)));
      barrier(back.Get(),D3D12_RESOURCE_STATE_PRESENT,D3D12_RESOURCE_STATE_COPY_DEST);
      cmd->CopyResource(back.Get(),out.resource.Get());
      barrier(back.Get(),D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_PRESENT);
      show=true;
    }
    changed=false;++frames;
  }
  void packet(const float* p,size_t count){
    auto begin=chrono::steady_clock::now();
    decode(*this,p,count);
    flush();dest=nullptr;submit();
    submitMs+=chrono::duration<double,milli>(chrono::steady_clock::now()-begin).count();
  }
  void bounds(const int32_t* p,size_t count){pane.bounds(p,count);changed=true;}
  void refresh(){changed=true;}
  U pending() const {
    auto done=fence->GetCompletedValue();
    return U(flights[0].fence>done)+U(flights[1].fence>done);
  }
  napi_value snapshot(napi_env env){
    auto& out=textures.at(0);
    U stride=out.w*4,pitch=(stride+255)&~255u;
    auto buf=buffer(pitch*out.h,true);
    start();resolve();transition(out,D3D12_RESOURCE_STATE_COPY_SOURCE);
    D3D12_TEXTURE_COPY_LOCATION from{},to{};
    from.pResource=out.resource.Get();
    to.pResource=buf.Get();to.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
    to.PlacedFootprint={0,{rgba,out.w,out.h,1,pitch}};
    cmd->CopyTextureRegion(&to,0,0,0,&from,nullptr);
    submit();wait(submitted);
    napi_value result;void* data=nullptr;
    ensure(napi_create_buffer(env,Size(stride)*out.h,&data,&result)==napi_ok,"DX12 readback allocation");
    BYTE* pixels=nullptr;check(buf->Map(0,nullptr,reinterpret_cast<void**>(&pixels)));
    for(U i=0;i<out.h;i++)memcpy(static_cast<BYTE*>(data)+i*stride,pixels+i*pitch,stride);
    D3D12_RANGE empty{};buf->Unmap(0,&empty);
    return result;
  }
  napi_value stats(napi_env env){
    napi_value out,name;napi_create_object(env,&out);
    auto stat=[&](const char* key,auto number){
      napi_value value;napi_create_double(env,double(number),&value);napi_set_named_property(env,out,key,value);
    };
    stat("effectiveSamples",samples);stat("spriteDraws",spriteDraws);stat("maxGrid",1);stat("batchSlots",16);
    stat("frames",frames);stat("draws",draws);stat("quads",instances);stat("dirtyRects",partials);
    stat("samples",samples);stat("requestedSamples",requested);stat("msaaMask",mask);stat("grid",1);
    stat("maxSide",16384);stat("aaBytes",512u<<20);stat("portraitAA",0);
    stat("pending",pending());stat("fenceWaits",waits);stat("submissions",submitted);stat("unchanged",unchanged);
    stat("textureBytes",textureBytes);stat("compactBytes",compactBytes);stat("uploads",uploads);
    stat("bc7",bc7);stat("bc7Supported",bc7Supported);stat("bc7Textures",bc7Textures);stat("bc7BytesSaved",bc7BytesSaved);
    stat("storageSaved",storageSaved);stat("compactTextures",compactTextures);stat("submitMs",submitMs);
    napi_create_string_utf8(env,"dx12",NAPI_AUTO_LENGTH,&name);napi_set_named_property(env,out,"backend",name);
    napi_create_string_utf8(env,adapter,NAPI_AUTO_LENGTH,&name);napi_set_named_property(env,out,"adapter",name);
    return out;
  }
};
using Engine=unique_ptr<Renderer>;
napi_value dispatch(napi_env env,napi_callback_info info){
  Engine* state=nullptr;
  try{
    size_t n=2,len=0;void *user=nullptr,*data=nullptr;
    napi_value args[2],result;U op=0;
    ensure(napi_get_cb_info(env,info,&n,args,nullptr,&user)==napi_ok&&n&&
      napi_get_value_uint32(env,args[0],&op)==napi_ok,"Invalid DX12 call");
    state=static_cast<Engine*>(user);
    auto& e=*state;
    if(n>1)ensure(napi_get_buffer_info(env,args[1],&data,&len)==napi_ok,"Invalid DX12 buffer");
    if(op==6){e.reset();napi_get_undefined(env,&result);return result;}
    if(op==0){
      ensure(!e&&(len==16||len==24||len==32||len==36),"Invalid DX12 initialization");
      U init[9]{};memcpy(init,data,len);
      ensure(!init[5]&&!init[6]&&(len<32||init[7]==1)&&init[8]<=1,"Unsupported DX12 options");
      e=make_unique<Renderer>();
      e->init(init[0]|uintptr_t(init[1])<<32,init[2],init[3],max(1u,init[4]),init[8]!=0);
    }
    ensure(bool(e),"DX12 renderer has not started");
    switch(op){
      case 0:case 3:case 5:break;
      case 1:{
        ensure(len&&len%4==0&&len<=128u*1024*1024,"Invalid DX12 packet size");
        if(uintptr_t(data)%alignof(float)){
          vector<float> aligned(len/4);memcpy(aligned.data(),data,len);e->packet(aligned.data(),aligned.size());
        }else e->packet(static_cast<const float*>(data),len/4);
        break;
      }
      case 2:{
        ensure(len>=16&&len%16==0&&len<=16384,"Invalid DX12 bounds");
        vector<int32_t> bounds(len/4);memcpy(bounds.data(),data,len);e->bounds(bounds.data(),bounds.size());break;
      }
      case 4:return e->snapshot(env);
      case 7:e->refresh();break;
      case 8:napi_create_uint32(env,e->pending(),&result);return result;
      default:throw runtime_error("Unknown DX12 operation");
    }
    return e->stats(env);
  }catch(const exception& ex){
    if(state)state->reset();
    napi_throw_error(env,nullptr,ex.what());return nullptr;
  }
}
napi_value init(napi_env env,napi_value){
  auto state=make_unique<Engine>();napi_value fn;
  if(napi_create_function(env,"dispatch",NAPI_AUTO_LENGTH,dispatch,state.get(),&fn)!=napi_ok||
     napi_add_env_cleanup_hook(env,[](void* p){delete static_cast<Engine*>(p);},state.get())!=napi_ok){
    napi_throw_error(env,nullptr,"Cannot initialize DX12 module");return nullptr;
  }
  state.release();return fn;
}
}
NAPI_MODULE(kd12,init)
