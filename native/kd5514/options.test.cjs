// SPDX-License-Identifier: MIT
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {preferences,defaults,validate,page}=require('./overlay/app/rusted-kinks/options.cjs');
const html=['Game/pixi.min.js','Scripts/lib/pixi-filters.js','./kd-hybrid/kd-hybrid-bootstrap.js','./KDRegions5514.js',
 './out/main.js','./KDPlay5514.js','./kd5514-turns.js','./other-mod.js'].map(s=>'<script src="'+s+'"></script>').join('');
test('keep third-party integrations, load one graphics backend and gate turns',()=>{
 for(const renderer of ['native','pixi','on12']){
  const s=page(html,{...defaults,renderer,profile:'battery'});
  assert.equal(s.includes('Game/pixi.min.js'),renderer!=='native');
  assert.equal(s.includes('rusted-kinks/scene.js'),renderer==='native');
  assert.equal(s.includes('rusted-kinks/KDRegions5514.js'),renderer!=='native');
  assert.equal(s.split('kd5514-turns.js').length,2);
  assert(s.includes('other-mod.js')&&s.includes('kd-hybrid-bootstrap.js'));
  assert(s.indexOf('out/main.js')<s.indexOf('rusted-kinks/settings.js'));
 }
 assert(!page(html,{...defaults,turns:false}).includes('kd5514-turns.js'));
 assert.throws(()=>page('<html></html>',defaults));
});
test('preferences are isolated and reject unexpected option values',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rk-options-'));
 const p=preferences(dir),file=path.join(dir,'rusted-kinks.graphics.json');
 t.after(()=>{fs.rmSync(file,{force:true});fs.rmdirSync(dir)});
 assert.deepEqual(p.read(),defaults);
 const chosen={...defaults,renderer:'native',profile:'laptop',samples:4};
 p.save({...chosen,unknown:true});
 assert.deepEqual(preferences(dir).read(),chosen);
 assert.throws(()=>p.save({...chosen,profile:'invalid'}));
 assert.throws(()=>validate({...chosen,samples:'4'}));
 assert.deepEqual(p.read(),chosen);
 fs.writeFileSync(file,'{');
 assert.deepEqual(p.read(),defaults);
});
test('settings buttons persist independently and gate portrait AA',async()=>{
 let saved;
 const box={window:{rustedGraphics:{requested:defaults,running:defaults,save:async x=>(saved=x)}},
  KDModConfigs:{},addEventListener(){},KDDrawModConfigs(){}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/settings.js'),'utf8'),box);
 const rows=box.KDModConfigs.RustedKinksGraphics;
 async function click(i){assert(rows[i].click());await new Promise(setImmediate)}
 assert(rows[2].block());await click(0);await click(1);
 assert.equal(saved.renderer,'native');assert.equal(saved.profile,'laptop');
 assert(!rows[3].block());await click(2);assert.equal(saved.samples,4);
 await click(2);assert.equal(saved.samples,1);assert(rows[3].block());
 await click(4);assert.equal(saved.turns,false);
 assert.match(rows[6].name,/Restart/);
});
