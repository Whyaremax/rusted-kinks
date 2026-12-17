// SPDX-License-Identifier: MPL-2.0
// Engine methods. All D3D work and coverage data stay on the render thread.
ComPtr<ID3D11ComputeShader> summarize;
ComPtr<ID3D11Buffer> summaryBuffer;
ComPtr<ID3D11UnorderedAccessView> outputFlags;
unsigned capacity=0;
atomic<unsigned> mapsReady{0},mapFailures{0},plans{0};
atomic<unsigned long long> coveredTexels{0},emptyTexels{0},trimmedTexels{0};
atomic<long long> savedBytes{0};
// Only the most recent stack is retained. The packet offset can change
// when unrelated parts of the HUD are culled, so key by ordered records.
vector<size_t> candidates;
vector<TilePlan> visible;
vector<float> previousLayers;
size_t nextLayer=0;
float previousWidth=0,previousHeight=0;
unsigned reusedPlans=0;
unsigned long long reusedCovered=0,reusedEmpty=0,reusedTrimmed=0;
atomic<unsigned> planHits{0};
float clipLeft=0,clipTop=0,clipRight=0,clipBottom=0;
bool partialClip=false;
void initCoverage(){
 ComPtr<ID3DBlob> code;
 if(SUCCEEDED(D3DCompile(coverageShader,sizeof(coverageShader)-1,nullptr,nullptr,nullptr,"cs","cs_5_0",
    D3DCOMPILE_OPTIMIZATION_LEVEL3,0,&code,nullptr))&&
    SUCCEEDED(d->CreateComputeShader(code->GetBufferPointer(),code->GetBufferSize(),nullptr,&summarize)))return;
 mapFailures++;
}
static long long savings(const Texture& t){
 auto& c=t.coverage;
 return c.width?4LL*(1LL*c.width*c.height-1LL*t.w*t.h):0;
}
void measure(Texture& t){
 if(!summarize)return;
 const unsigned cols=(t.w+15)/16,rows=(t.h+15)/16,n=cols*rows;
 D3D11_BUFFER_DESC desc={};desc.ByteWidth=n*4;
 if(n>capacity){
  desc.BindFlags=D3D11_BIND_UNORDERED_ACCESS;
  D3D11_UNORDERED_ACCESS_VIEW_DESC u={};u.Format=DXGI_FORMAT_R32_UINT;
  u.ViewDimension=D3D11_UAV_DIMENSION_BUFFER;u.Buffer.NumElements=n;
  capacity=0;outputFlags.Reset();summaryBuffer.Reset();
  check(d->CreateBuffer(&desc,nullptr,&summaryBuffer));
  check(d->CreateUnorderedAccessView(summaryBuffer.Get(),&u,&outputFlags));capacity=n;
 }
 desc.BindFlags=0;desc.Usage=D3D11_USAGE_STAGING;desc.CPUAccessFlags=D3D11_CPU_ACCESS_READ;
 check(d->CreateBuffer(&desc,nullptr,&t.coverage.readback));
 ctx->CSSetShader(summarize.Get(),nullptr,0);
 ctx->CSSetShaderResources(0,1,t.srv.GetAddressOf());
 ctx->CSSetUnorderedAccessViews(0,1,outputFlags.GetAddressOf(),nullptr);
 ctx->Dispatch(cols,rows,1);
 ID3D11UnorderedAccessView* noOutput=nullptr;ID3D11ShaderResourceView* noInput=nullptr;
 ctx->CSSetUnorderedAccessViews(0,1,&noOutput,nullptr);
 ctx->CSSetShaderResources(0,1,&noInput);ctx->CSSetShader(nullptr,nullptr,0);
 D3D11_BOX box={0,0,0,n*4,1,1};
 ctx->CopySubresourceRegion(t.coverage.readback.Get(),0,0,0,0,summaryBuffer.Get(),0,&box);
}
bool available(Texture& t){
 auto& c=t.coverage;
 if(!c.readback)return !c.flags.empty();
 D3D11_MAPPED_SUBRESOURCE mapped={};
 HRESULT hr=ctx->Map(c.readback.Get(),0,D3D11_MAP_READ,D3D11_MAP_FLAG_DO_NOT_WAIT,&mapped);
 if(hr==DXGI_ERROR_WAS_STILL_DRAWING)return false;
 if(FAILED(hr)){mapFailures++;c.readback.Reset();return false;}
 const auto p=static_cast<unsigned*>(mapped.pData);
 c.flags.assign(p,p+((t.w+15)/16)*((t.h+15)/16));
 ctx->Unmap(c.readback.Get(),0);c.readback.Reset();mapsReady++;return true;
}
// Match by the entire screen transform and original texel grid. No coverage is shared
// between differently aligned layers, even if their bounding boxes overlap.
void plan(const vector<float>& data,size_t first,const RECT& clip){
 const auto& screen=textures.at(0);
 partialClip=clip.left>0||clip.top>0||clip.right<LONG(screen.w)||clip.bottom<LONG(screen.h);
 if(partialClip){
  // Compare normalized positions before appending tiles to the dynamic
  // instance buffer. Allow a physical pixel on each side for rasterization.
  clipLeft=(clip.left-1.f)/screen.w;clipTop=(clip.top-1.f)/screen.h;
  clipRight=(clip.right+1.f)/screen.w;clipBottom=(clip.bottom+1.f)/screen.h;
 }
 candidates.clear();nextLayer=0;
 // Compact sprites have no portrait marker. Collect just the full records
 // eligible for coverage in this target, then visit those front to back.
 for(size_t i=first;i<data.size();){
  float op=data[i];
  size_t length=op==4?34:op==11?16:op==12?11:0;
  if(!length||length>data.size()-i)break;
  if(op==4&&data[i+29]==-1)candidates.push_back(i);
  i+=length;
 }
 if(candidates.empty())return;
 bool match=previousLayers.size()==34*candidates.size()&&w==previousWidth&&h==previousHeight;
 for(size_t i=0;match&&i<candidates.size();i++)
  match=!memcmp(previousLayers.data()+34*i,data.data()+candidates[i],34*sizeof(float));
 if(match){
  plans+=reusedPlans;coveredTexels+=reusedCovered;emptyTexels+=reusedEmpty;trimmedTexels+=reusedTrimmed;
  planHits++;return;
 }
 // Never snapshot a stack while its asynchronous coverage readback is
 // pending. A new bind or a released portrait also invalidates the cache.
 previousLayers.clear();
 bool cacheable=candidates.size()<=128;
 visible.resize(candidates.size());
 for(auto& item:visible){item.valid=false;item.rects.clear();}
 unsigned made=0;
 vector<Grid> grids;
 unsigned long long covered=0,empty=0,trimmed=0;
 for(size_t i=candidates.size();i-- >0;){
  size_t j=candidates[i];auto v=data.data()+j+6;
  if(v[23]!=-1||data[j+2]!=0||data[j+4]!=0||data[j+5]!=0||
     v[15]!=1||v[16]>0||v[17]>0||v[18]<w||v[19]<h||
     v[0]!=v[4]||v[1]!=v[3]||v[2]!=v[6]||v[5]!=v[7]||
     v[8]!=0||v[9]!=0||v[10]!=1||v[11]!=1)continue;
  float id=data[j+1];if(!(id>0&&id<16777216&&floorf(id)==id))continue;
  auto it=textures.find(unsigned(id));if(it==textures.end())continue;
  auto& t=it->second;auto& c=t.coverage;
  if(!c.width||abs(v[2]-v[0])*screen.w/w<c.width*.25f||
     abs(v[5]-v[1])*screen.h/h<c.height*.25f)continue;
  if(!available(t)){cacheable=false;continue;}
  Grid* aligned=nullptr;
  for(auto& g:grids)if(g.x==v[0]&&g.y==v[1]&&g.right==v[2]&&g.bottom==v[5]&&
      g.width==c.width&&g.height==c.height){aligned=&g;break;}
  const unsigned stride=(c.width+15)/16,cols=(t.w+15)/16,rows=(t.h+15)/16;
  if(!aligned){
   if(grids.size()>=16)continue;
   grids.push_back({v[0],v[1],v[2],v[5],c.width,c.height,vector<unsigned char>(stride*((c.height+15)/16))});
   aligned=&grids.back();
  }
  auto& result=visible[i];result.valid=true;made++;
  auto& rects=result.rects;
  // Join runs on the coarse grid, but tighten each emitted rectangle to
  // visible quadrants. Two neighboring runs can never overlap this way.
  const auto oldEmpty=empty,oldCovered=covered;
  struct Run {unsigned end=0,row=0;size_t index=0;};
  vector<Run> above(cols);
  for(unsigned y=0;y<rows;y++){
   unsigned start=cols;
   TileRect bounds{};
   for(unsigned x=0;x<=cols;x++){
    if(x<cols){
     unsigned flags=c.flags[y*cols+x];
     auto& top=aligned->opaque[(c.y/16+y)*stride+c.x/16+x];
     // Each even bit marks content. The next bit vetoes full opacity.
     unsigned content=flags&0x55;
     if((x+1)*16>=t.w+8)content&=0x11;
     if((y+1)*16>=t.h+8)content&=0x05;
     unsigned draw=content&~top;
     // Only claim a partial edge tile when it ends at the full layer edge.
     if(((x+1)*16<=t.w||c.x+t.w==c.width)&&((y+1)*16<=t.h||c.y+t.h==c.height))
      top|=static_cast<unsigned char>(content&~(flags>>1));
     if(draw){
      const unsigned l=x*16+((draw&0x11)?0:8),r=min(t.w,x*16+((draw&0x44)?16:8));
      const unsigned a=y*16+((draw&0x05)?0:8),b=min(t.h,y*16+((draw&0x50)?16:8));
      if(start==cols){start=x;bounds={l,a,r,b};}
      else{bounds.r=r;bounds.t=min(bounds.t,a);bounds.b=max(bounds.b,b);}
      continue;
     }
     const unsigned area=min(16u,t.w-16*x)*min(16u,t.h-16*y);
     if(content)covered+=area;else empty+=area;
    }
    if(start==cols)continue;
    auto& prev=above[start];
    if(prev.end==x&&prev.row==y){
     auto& box=rects[prev.index];
     box.l=min(box.l,bounds.l);box.r=max(box.r,bounds.r);box.b=bounds.b;
    }else{
     prev.index=rects.size();rects.push_back(bounds);
    }
    prev.end=x;prev.row=y+1;
    start=cols;
   }
  }
  // Pathological checkerboard masks are cheaper to draw as one rectangle.
  if(rects.size()>1024){
   result.valid=false;empty=oldEmpty;covered=oldCovered;
  }else{
   unsigned area=0;
   for(const auto& r:rects)area+=(r.r-r.l)*(r.b-r.t);
   trimmed+=t.w*t.h-area-(empty-oldEmpty+covered-oldCovered);
  }
 }
 plans+=made;coveredTexels+=covered;emptyTexels+=empty;trimmedTexels+=trimmed;
 if(cacheable&&made){
  previousLayers.reserve(34*candidates.size());
  for(size_t j:candidates)previousLayers.insert(previousLayers.end(),data.data()+j,data.data()+j+34);
  previousWidth=w;previousHeight=h;
  reusedPlans=made;reusedCovered=covered;reusedEmpty=empty;reusedTrimmed=trimmed;
 }
}
void emit(const Instance& original,const Texture& t,size_t index){
 const auto& c=t.coverage;
 const TilePlan* tiles=nullptr;
 if(!current&&nextLayer<candidates.size()&&candidates[nextLayer]==index)
  tiles=&visible[nextLayer++];
 auto push=[&](const Instance& item){batch.push_back(item);};
 if(!c.width){push(original);return;}
 Instance item=original;auto v=item.v;
 if(current||v[23]>=0||v[0]==v[2]||v[1]==v[5]||v[8]!=0||v[9]!=0||v[10]!=1||v[11]!=1){
  // Other consumers (including warped geometry) keep their original geometry.
  for(int i:{8,10})v[i]=(v[i]*c.width-c.x)/t.w;
  for(int i:{9,11})v[i]=(v[i]*c.height-c.y)/t.h;
  push(item);return;
 }
 const float dx=(v[2]-v[0])/c.width,dy=(v[5]-v[1])/c.height;
 const float left=v[0]+dx*c.x,top=v[1]+dy*c.y;
 // Evaluate UV from the pixel center. Every tile and the unsplit control use
 // exactly the same expression, including for a horizontally mirrored portrait.
 v[8]=left*textures.at(0).w*grid;v[9]=top*textures.at(0).h*grid;
 v[10]=1.f/(dx*t.w*textures.at(0).w*grid);v[11]=1.f/(dy*t.h*textures.at(0).h*grid);
 auto rect=[&](TileRect r){
  v[0]=v[4]=left+dx*r.l;v[2]=v[6]=left+dx*r.r;
  v[1]=v[3]=top+dy*r.t;v[5]=v[7]=top+dy*r.b;
  if(partialClip&&(max(v[0],v[2])<clipLeft||min(v[0],v[2])>clipRight||
                   max(v[1],v[5])<clipTop||min(v[1],v[5])>clipBottom))return;
  push(item);
 };
 if(!tiles||!tiles->valid||batch.size()+tiles->rects.size()>limit)
  rect({0,0,t.w,t.h});
 else for(auto& r:tiles->rects)rect(r);
}
