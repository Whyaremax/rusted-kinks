const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/reports.js'),'utf8');
test('native Vulkan reports identify the active backend',()=>{
 const g={rustedGraphics:{nativeBackend:'vulkan',running:{renderer:'native',profile:'laptop'}},
  KinkyDungeonGenerateErrorReport:()=> 'Crash\nstack'};
 vm.runInNewContext(source,g);
 assert.match(g.KinkyDungeonGenerateErrorReport(),/native Vulkan \| laptop/);
});
test('reports keep the original error and save, and attribute only observed hook replacements',async()=>{
 const g={KD5514Turns:{installed:['hook'],wasm:true},hook(){},
  KinkyDungeonGenerateErrorReport:()=> 'Crash\nstack',
  KinkyDungeonGenerateLoadErrorReport:()=> 'Load\nsave-code',
  localStorage:{getItem:()=>g.mod},
  FileReader:class {readAsText(){return this.onload()}}};
 vm.runInNewContext(source,g);
 vm.runInNewContext(source,g);
 async function load(name,res){
  g.mod=name;
  const reader=new g.FileReader();
  reader.onload=async function(){await eval(res)};
  await reader.readAsText({name:'mod.ks'});
 }
 await load('normal.zip','true');
 assert.doesNotMatch(g.KinkyDungeonGenerateErrorReport(),/Rusted Kink tainted by/);
 await load('dir/changed.zip','g.hook=()=>1');
 await load('later.zip','Promise.resolve().then(()=>g.hook=()=>2)');
 const report=g.KinkyDungeonGenerateErrorReport();
 assert.equal(report.split('Game tainted by Rusted Kink').length,2);
 assert.match(report,/Rusted Kink tainted by changed.zip .*hook/);
 assert.match(report,/Rusted Kink tainted by unknown/);
 assert.doesNotMatch(report,/dir|later.zip|normal.zip/);
 assert.ok(report.endsWith('stack'));
 assert.ok(g.KinkyDungeonGenerateLoadErrorReport().endsWith('save-code'));
});
