// SPDX-License-Identifier: MPL-2.0
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createRequire}=require('node:module'),crypto=require('node:crypto');
const fs=require('node:fs'),vm=require('node:vm');
const file=require.resolve('./overlay/app/rusted-kinks/game-source.cjs');
const loader=require('./overlay/app/rusted-kinks/loader.cjs');
const original=[
 '// 地図',
 'let modFiles = await API.getMods();',
 'return (new zip.ZipReader(new zip.BlobReader(file))).getEntries(options);',
 'const entry = entries.find((ent) => ent.filename == file);',
 '// 🗝️'
].join('\r\n');
const bytes=Buffer.from(original);
const hash=crypto.createHash('sha256').update(bytes).digest('hex');

test('only consume the verified script on a script request, recheck disk on reload',async()=>{
 let handler,reads=0,hashes=0,disk=Buffer.from('changed');
 const protocol={registerSchemesAsPrivileged(){},handle(name,fn){handler=fn}};
 const app={whenReady:()=>Promise.resolve(),getAppPath:()=>'.'};
 const load=createRequire(file),module={};
 function local(name){
  if(name==='electron')return {app,protocol};
  if(name==='node:fs')return {readFileSync(){reads++;return disk}};
  if(name==='node:crypto')return {randomUUID:crypto.randomUUID,
   createHash(name){hashes++;return crypto.createHash(name)}};
  return load(name);
 }
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{require:local,module,Buffer,Response,console});
 const html='<script src="./out/main.js"></script>';
 const assets={route:()=>new Response(null,{status:404})};
 const page=module.exports(hash,assets,bytes);
 const url=page(html,true).match(/src="([^"]+)"/)[1];
 await Promise.resolve();
 assert.equal(handler({url:url+'?unknown'}).status,404);
 assert.equal(await handler({url}).text(),loader(original));
 assert.deepEqual([reads,hashes],[0,0]);
 assert.equal(await handler({url}).text(),'changed');
 assert.deepEqual([reads,hashes],[1,1]);
 disk=bytes;
 const legacy=module.exports(hash,assets);
 await Promise.resolve();
 const base=legacy(html,false).match(/src="([^"]+)"/)[1];
 assert.equal(await handler({url:base}).text(),original);
 assert.deepEqual([reads,hashes],[2,2]);
});

test('streamed loader refuses missing or repeated anchors',()=>{
 const {patchBundle}=require(file);
 for(const source of ['',original+'\n'+original])
  assert.throws(()=>patchBundle(Buffer.from(source),true),/Unexpected KD loader/);
});

test('battery initializes the main canvas at 1x and requests low-power WebGL only on that canvas',()=>{
 const {patchBundle}=require(file);
 for(const eol of ['\n','\r\n']){
  const canvas=['let resolution = KDResolutionList[KDGetResolutionIndex()];',
   'KinkyDungeonSetupCrashHandler();','var PIXIapp = new PIXI.Application({',
   '    antialias: true,',"    powerPreference: 'high-performance',",
   '    resolution: resolution,','    width: PIXIWidth,','    height: PIXIHeight,','});'].join(eol);
  const other="new PIXI.Application({antialias: true, powerPreference: 'high-performance'});";
  const source=Buffer.from('// Ω'+eol+canvas+eol+other);
  assert.equal(patchBundle(source,false,false).toString(),source.toString());
  const contexts=[];
  const context={KinkyDungeonSetupCrashHandler(){},PIXIWidth:2000,PIXIHeight:1000,
   PIXI:{Application:class{constructor(args){contexts.push({...args})}}}};
  vm.runInNewContext(patchBundle(source,false,true).toString(),context);
  assert.deepEqual(contexts,[
   {antialias:false,powerPreference:'low-power',resolution:1,width:2000,height:1000},
   {antialias:true,powerPreference:'high-performance'}
  ]);
  for(const changed of [canvas.replace('antialias: true','antialias: custom'),canvas+eol+canvas])
   assert.equal(patchBundle(Buffer.from(changed),false,true).toString(),changed);
 }
});
