// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const dir=path.join(__dirname,'overlay/app/rusted-kinks');
function harness(t){
 const files=new Map(),root=fs.mkdtempSync(path.join(os.tmpdir(),'rk-zips-'));
 const mods=path.join(root,'Mods');
 fs.mkdirSync(mods);
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const fake={app:{getAppPath:()=>path.join(root,'resources','app')},
  ipcMain:{handle:(k,f)=>files.set(k,f),on(){}}};
 const main={exports:{},require:key=>key==='electron'?fake:require(key),Buffer};
 vm.runInNewContext(fs.readFileSync(path.join(dir,'archives.cjs'),'utf8'),main);
 const event={sender:{}};
 main.exports.install(e=>assert.equal(e,event));
 const catalog=()=>files.get('rk-catalog')(event);
 const archive=(i,offset)=>files.get('rk-archive')(event,i,offset);
 const sizes=[];
 const page={Blob,console:{warn(){}},model:{},URL,
  rustedGraphics:{catalog,onImage(){},archive:async(i,offset)=>{
   const bytes=await archive(i,offset);sizes.push(bytes.length);
   return bytes;
  }}};
 vm.runInNewContext(fs.readFileSync(path.join(dir,'archives.js'),'utf8')+';globalThis.api=RKArchives',page);
 return {mods,archive,catalog,sizes,load:api=>page.api.files(api)};
}
test('mod transfer is bounded and returns identical Blob bytes in catalog order',async t=>{
 const h=harness(t),step=4*1024*1024;
 const big=Buffer.alloc(step*2+17,87);big[step]=3;big[step*2]=13;
 fs.writeFileSync(path.join(h.mods,'test.zip'),big);
 fs.writeFileSync(path.join(h.mods,'empty.zip'),'');
 fs.writeFileSync(path.join(h.mods,'other.txt'),'');
 const expected=Array.from(h.catalog().files);
 const files=await h.load({getMods(){assert.fail('unexpected fallback')}});
 assert.deepEqual(Array.from(files,f=>f.base),expected);
 assert.deepEqual(h.sizes,[step,step,17]);
 for(const {file,base} of files){
  assert(file instanceof Blob);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),fs.readFileSync(path.join(h.mods,base)));
 }
});
test('misaligned reads and changed files fail before mixing archive revisions',async t=>{
 const h=harness(t),file=path.join(h.mods,'test.zip');
 fs.writeFileSync(file,'original');h.catalog();
 await assert.rejects(h.archive(0,1),/unavailable/);
 await assert.rejects(h.archive(0,-1),/unavailable/);
 await assert.rejects(h.archive(1,0),/unavailable/);
 fs.writeFileSync(file,'different length');
 await assert.rejects(h.archive(0,0),/changed/);
});

test('directory coalesces opens, retries errors and isolates each reader',async()=>{
 const page={structuredClone,URL,rustedGraphics:{catalog(){},onImage(){}}};
 vm.runInNewContext(fs.readFileSync(path.join(dir,'archives.js'),'utf8')+';globalThis.api=RKArchives',page);
 const file={},read=open=>page.api.directory(file,open);
 await assert.rejects(read(async()=>{throw Error('retry')}),/retry/);
 class Entry{
  constructor(){
   this.filename='item';
   this.rawFilename=new Uint8Array([1]);
   this.flags={valid:true};
   Object.defineProperty(this,'offset',{value:3});
  }
  getData(){return this.offset}
 }
 let opens=0;
 const open=async()=>{opens++;return [new Entry()]};
 const [a,b]=await Promise.all([read(open),read(open)]);
 assert.notEqual(a,b);
 assert.notEqual(a[0],b[0]);
 assert(b[0] instanceof Entry);
 a[0].rawFilename[0]=9;
 a[0].flags.valid=false;
 a[0].getData=null;
 a.length=0;
 for(const [item] of [b,await read(open)]){
  assert.equal(item.getData(),3);
  assert.equal(item.flags.valid,true);
  assert.equal(item.rawFilename[0],1);
 }
 assert.equal(opens,1);
});
const bundle=process.env.KD_GAME_JS||path.resolve(__dirname,'../../../../resources/app/out/main.js');
const lib=path.resolve(path.dirname(bundle),'../Scripts/lib/zip-full.min.js');
test('KD metadata, published entries, later script reads and deferred PNG use independent views',
 {skip:fs.existsSync(bundle)&&fs.existsSync(lib)?false:'Set KD_GAME_JS to a local 5.5.14 bundle',timeout:10000},async()=>{
 const zip=require(lib);
 zip.configure({useWebWorkers:false});
 let opens=0,image;
 class Reader extends zip.ZipReader{
  getEntries(options){opens++;return super.getEntries(options)}
 }
 async function archive(name,priority,script){
  const writer=new zip.ZipWriter(new zip.BlobWriter());
  const info={priority,fileorder:[name]};
  await writer.add('mod.json',new zip.TextReader(JSON.stringify(info)),{level:0});
  await writer.add(name,new zip.TextReader(script),{level:0});
  if(!priority)await writer.add('Models/test.png',new zip.Uint8ArrayReader(Uint8Array.of(1,2,3)),{level:0});
  return new File([await writer.close()],name+'.zip');
 }
 const noop=()=>{};
 const page={zip:{...zip,ZipReader:Reader},File,Blob,fetch,URL,structuredClone,AbortController,
  FileReader:class{async readAsText(blob){this.onload({target:{result:await blob.text()}})}},
  rustedGraphics:{catalog:async()=>({prefix:'rkasset://test/',files:[]}),onImage:f=>{image=f}},
  KDMods:{later:await archive('later.ks',0,'events.push("later")'),
   first:await archive('first.js',1,'events.push("first");editPublished()')},
  events:[],KDModFileCount:0,KDLoading:false,KDExecuted:false,KDOffline:false,KDModInfo:{},KDModFiles:{},
  KDModLoadOrder:[],KDAllModFiles:[],KDToggles:{},TranslationLanguage:'',KinkyDungeonRootDirectory:'Game/',
  KDLoadModJSON:JSON.parse,KDModsLoadingHook:noop,KDLoadModSettings:noop,KDLoadPerks:noop,
  KinkyDungeonRefreshRestraintsCache:noop,KinkyDungeonRefreshEnemiesCache:noop,KinkyDungeonSendEvent:noop,
  KDRefreshCharacter:new Map(),KinkyDungeonPlayer:{},KinkyDungeonDressPlayer:noop,
  localStorage:{getItem:noop,setItem:noop,removeItem:noop},
  PIXI:{utils:{path:{extname:path.extname,toAbsolute:k=>k}},Assets:{resolver:{add:noop}}}
 };
 // Simulate edits by a previously loaded mod without replacing any script bytes.
 page.editPublished=()=>{
  const entry=page.KDAllModFiles.find(e=>e.filename==='later.ks');
  entry.getData=null;
  page.KDAllModFiles.find(e=>e.filename==='Models/test.png').filename='renamed.png';
 };
 const source=require(path.join(dir,'loader.cjs'))(fs.readFileSync(bundle,'utf8'));
 function extract(marker,stop){
  const start=source.indexOf(marker),end=source.indexOf(stop,start);
  assert(start>=0&&end>start,marker);
  return source.slice(start,end);
 }
 vm.runInNewContext([
  fs.readFileSync(path.join(dir,'archives.js'),'utf8'),
  extract('const model = (() => {','const PIXIWidth ='),
  // Existing source-mode installs also check these startup identities.
  'const KDHybridModAssetGetURL=model.getURL,KDHybridModAssetURLFactory=URL.createObjectURL,KDHybridModAssetURLRevoke=URL.revokeObjectURL;',
  extract('async function KDUpdateModInfo()','let KDModLoadOrder ='),
  extract('async function KDExecuteMods()','function KinkyDungeonShowModLoadFailedModal'),
  'globalThis.api=RKArchives'
 ].join('\n'),page);
 await page.api.files({});
 await page.KDUpdateModInfo();
 assert.deepEqual(Array.from(page.KDModLoadOrder,m=>m.name),['first','later']);
 await page.KDExecuteMods();
 assert.deepEqual(page.events,['first','later']);
 assert.equal(opens,2);
 assert.equal(page.api.stats().reads,0);
 assert.deepEqual([...await image(page.KDModFiles['Models/test.png'])],[1,2,3]);
 assert.equal(page.api.stats().reads,1);
});
