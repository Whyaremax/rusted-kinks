// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const loader=require('./overlay/app/rusted-kinks/loader.cjs');
const script=new vm.Script(fs.readFileSync(require.resolve('./overlay/app/rusted-kinks/mod-compat.js'),'utf8'));

function game(){
 const calls=[],loaded=[],masks=new Map(),files={};
 const ctx=vm.createContext({
  KDModInfo:{r:{modname:"Rika's Custom Restraints",modbuild:1.7}},
  KDModLoadOrder:[{name:'r',fileorder:[]}],KinkyDungeonRootDirectory:'Game/',
  KDModFiles:files,KDModelDresses:{},KDLoadingMax:0,KDLoadingDone:0,
  KinkyDungeonHiddenFactions:new Set(),KDEventMapGeneric:{},ModelDefs:{BalletHeelsRestraint:{}},
  KinkyDungeonRestraints:[{name:'RikaHeels',Asset:'LockingHeels'}],
  KDChangeMana(){},KDChangeWill(){},KinkyDungeonChangeWill(){return 42},
  KDAddEvent(map,event,key,fn){(map[event]??={})[key]=fn},
  PreloadDisplacement(list){calls.push(list)},DisplacementScale:0.5,
  fetch:async url=>({json:async()=>({meta:{image:url.split(':')[1]+'.png'},frames:{layer:{}}})}),
  PIXI:{
   Assets:{cache:new Map(),resolver:{},load(x){calls.push(x);return Promise.resolve('stock')}},
   Texture:{from(src,opts){return [src,opts]},
    async fromURL(url){loaded.push(url);return {baseTexture:{valid:true,url}}},
    addToCache(t,name){masks.set(name,t)}},
   Spritesheet:class {
    constructor(base,data){this.baseTexture=base;this.data=data}
    async parse(){this.textures=this.data.frames}
   }
  }
 });
 script.runInContext(ctx);
 ctx.RKModCompat.install();
 const fire=event=>Object.values(ctx.KDEventMapGeneric[event]).forEach(f=>f());
 return {ctx,calls,loaded,files,masks,assets:ctx.PIXI.Assets,fire};
}

test('ZIP resources precede consumers without changing script or translation order',()=>{
 const {ctx}=game(),files=['a.ks','b.csv','TextureAtlas\\a.json','b.js','c.png','mod.json'];
 assert.deepEqual([...ctx.RKModCompat.order(files)],[files[2],files[4],files[0],files[1],files[3],files[5]]);
 assert.equal(files[0],'a.ks');
});
test('version-checked loader supports stock and existing archive hooks without stacking edits',()=>{
 const src=String.raw`let processMod = async (mod) => { await mod.fileorder.reduce( KDModFiles[(KinkyDungeonRootDirectory + file).replace("\\", "/")] = `;
 const bytes=Buffer.from(src);
 assert.equal(loader.compatPlan(bytes).length,3);
 assert.equal(loader.compatPlan(Buffer.concat([bytes,bytes])).length,0);
 assert.deepEqual(loader.plan('await RKArchives.files(API); RKArchives.directory(file, open); RKArchives?.defer(entry)'),[]);
});
test('legacy wrappers retain mod overrides and do not overwrite modern models',()=>{
 const {ctx,fire}=game();
 const fn=ctx.PIXI.Assets.load;
 ctx.RKModCompat.install();
 assert.equal(ctx.PIXI.Assets.load,fn);
 ctx.KDChangeMana=(...args)=>args;
 assert.deepEqual(ctx.KinkyDungeonChangeMana(4),['','','',4]);
 assert.equal(ctx.KinkyDungeonChangeWill(),42);
 ctx.KDModelDresses.suit='modern';
 ctx.KinkyDungeonDresses.suit='old';
 assert.equal(ctx.KDModelDresses.suit,'modern');
 ctx.ModelDefs.RopeBoxtie3={};
 ctx.ModelDefs.ShacklesWrists={};
 ctx.KinkyDungeonRestraints.push({name:'RikaRopeHogtie',Model:'RopeBoxTie3'},
  {name:'RikaManacles',Asset:'Manacles'},{name:'Invisible',Asset:'Manacles'});
 fire('afterModSettingsLoad');
 assert.deepEqual(ctx.KinkyDungeonRestraints.slice(1).map(x=>x.Model),['RopeBoxtie3','ShacklesWrists',undefined]);
 const heels=ctx.KinkyDungeonRestraints[0];
 assert.equal(heels.Model,'BalletHeelsRestraint');
 assert.ok(heels.Filters.Shoe.red>heels.Filters.Shoe.green);
 const patched=game();
 patched.ctx.KinkyDungeonRestraints[0].Model='Custom';
 patched.fire('afterModSettingsLoad');
 assert.equal(patched.ctx.KinkyDungeonRestraints[0].Model,'Custom');
});
test('mixed assets use game paths, ZIP URL descriptors, aliases and stock parsers',async()=>{
 const {ctx,assets,files,loaded,calls}=game(),progress=[];
 files['Game/Items/mod.png']='blob:zip';
 const result=await assets.load([{src:'blob:zip',alias:'icon'},'Items\\mod.png','stock.png'],n=>progress.push(n));
 assert.equal(result['blob:zip'],result['Items\\mod.png']);
 assert.equal(result['stock.png'],'stock');
 assert.equal(assets.cache.get('icon'),result['blob:zip']);
 assert.equal(await assets.load('icon'),result['blob:zip']);
 assert.deepEqual(loaded,['blob:zip']);
 assert.equal(progress.at(-1),1);
 const custom={src:'Items/mod.png',loadParser:'custom'};
 await assets.load(custom);
 assert.deepEqual(calls,['stock.png',custom]);
 assert.equal(ctx.KDLoadingDone,ctx.KDLoadingMax);
});
test('ordinary Texture calls and Assets aliases find ZIP images and respect the texture cache',async()=>{
 const {ctx,assets,files,loaded}=game(),{Texture}=ctx.PIXI;
 files['Game/Items/mod.png']='blob:sprite';
 assets.resolver={hasKey:s=>s==='icon',resolve:()=>({src:'Items/mod.png'})};
 const options={resolution:2},canvas={width:16};
 assert.deepEqual(Texture.from('Items\\mod.png',options),['blob:sprite',options]);
 assert.equal(Texture.from(canvas)[0],canvas);
 assert.equal(Texture.from('loose.png')[0],'loose.png');
 await Texture.fromURL('icon');
 await assets.load('icon');
 assert.deepEqual(loaded,['blob:sprite','blob:sprite']);
 ctx.PIXI.utils={TextureCache:{icon:{baseTexture:{}}}};
 assert.equal(Texture.from('icon')[0],'icon');
 ctx.PIXI.utils.TextureCache.icon.destroyed=true;
 assert.equal(Texture.from('icon')[0],'blob:sprite');
 assert.equal(await assets.load({src:['img.svg','img.png']}),'stock');
 const legacy='file:///game/__rk_assets__/test/42.png';
 files['Game/Items/stream.png']=legacy;
 assets.resolver={hasKey:()=>true,resolve:()=>({src:legacy})};
 assert.equal(Texture.from('Items/stream.png')[0],legacy);
 assert.equal(Texture.from('mod-alias')[0],legacy);
 assert.equal((await assets.load('mod-alias')).baseTexture.url,legacy);
});
test('arbitrary ZIP sheets retry after a missing image and parse once on concurrent requests',async()=>{
 const {ctx,assets,files,loaded}=game();
 const request={src:'TextureAtlas/a.json',loadParser:'modAtlasLoader',alias:'test'};
 files['Game/'+request.src]='blob:a';
 await assert.rejects(assets.load(request),/Missing atlas entry/);
 files['Game/TextureAtlas/a.png']='rkasset://local/3.png';
 const [a,b]=await Promise.all([assets.load(request),assets.load(request)]);
 assert.equal(a,b);
 assert.equal(assets.cache.get('test'),a);
 assert.equal((await ctx.KDLegacyCompat.ready).frames,1);
 assert.equal(ctx.KDLoadingDone,ctx.KDLoadingMax);
 assert.deepEqual(loaded,['rkasset://local/3.png']);
});
test('mixed masks preload ZIP overrides and delegate other masks to the game',async()=>{
 const {ctx,files,masks,calls}=game();
 files['Game/DisplacementMaps/new.png']='blob:mask';
 await ctx.PreloadDisplacement(['stock.png','DisplacementMaps/new.png']);
 assert.equal(masks.get('DisplacementMaps/new.png').baseTexture.url,'blob:mask');
 assert.deepEqual([...calls[0]],['stock.png']);
});
