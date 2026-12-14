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
