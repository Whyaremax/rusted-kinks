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
  assert.equal(s.split('rusted-kinks/power.js" data-mode="battery"').length,2);
  assert.equal(s.includes('rusted-kinks/KDPlay5514.js'),renderer!=='native');
  assert.equal(s.split('rusted-kinks/models.js').length,2);
  assert(s.indexOf('out/main.js')<s.indexOf('rusted-kinks/models.js'));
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
function menu(running=defaults,extra={}){
 const texts=new Map(),registry={Other:[]};
 const box={window:{rustedGraphics:{requested:running,running,...extra,save:async x=>(box.saved=x)}},
  KDModConfigs:registry,KDModToggleTab:'RustedKinksGraphics',KDModPage:0,KDModListPage:0,
  KDBaseWhite:'#fff',addEventListener(){},DrawButtonKDEx:(id,click)=>box.buttons.set(id,click),
  DrawBoxKD(){},DrawTextFitKD:value=>box.notes.push(value),
  addTextKey:(k,v)=>texts.set(k,v),TextGet:k=>texts.get(k),HasText:k=>texts.has(k),
  KDDrawModConfigs(){
   box.sidebar=Object.keys(box.KDModConfigs);
   box.rows=box.KDModConfigs[box.KDModToggleTab];
   if(box.fail)throw Error('drawing interrupted');
  },
  draw(){box.notes=[];box.buttons=new Map();box.KDDrawModConfigs();assert.equal(box.KDModConfigs,registry)},
  select(folder){box.buttons.get('RKFolder_'+folder)();box.draw()},
  row(key){return box.rows.find(row=>row.refvar==='RK5514_'+key)},
  async click(key){assert(box.row(key).click());await new Promise(setImmediate);box.draw()}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'overlay/app/rusted-kinks/settings.js'),'utf8'),box);
 box.draw();return box;
}
test('graphics and performance folders preserve independent preferences and gate portrait AA',async()=>{
 const m=menu();
 assert(!m.buttons.has('RKFolder_KDHybrid'));
 assert(m.row('samples').block());await m.click('renderer');
 assert.equal(m.saved.renderer,'native');assert(!m.row('portraits').block());
 for(const samples of [4,8,16,1]){await m.click('samples');assert.equal(m.saved.samples,samples)}
 assert(m.row('portraits').block());
 m.select('Performance');assert(!m.row('samples'));
 await m.click('profile');await m.click('turns');
 assert.equal(m.saved.profile,'laptop');assert.equal(m.saved.turns,false);
 assert.match(m.notes.join(' '),/Restart/);
 m.select('Graphics');assert(!m.row('profile'));assert(m.row('portraits').block());
});
test('late Hybrid registration uses the original controls and settings key, including after reload',()=>{
 const m=menu(),registry=m.KDModConfigs;
 registry.KDHybrid=[{type:'boolean',refvar:'adaptiveFramePacing'}];
 m.KDModListPage=1;m.draw();assert.equal(m.KDModListPage,0);
 assert(!m.sidebar.includes('KDHybrid'));assert(Object.keys(registry).includes('KDHybrid'));
 m.KDModPage=2;m.select('KDHybrid');assert.equal(m.KDModPage,0);
 assert.equal(m.KDModToggleTab,'KDHybrid');assert.equal(m.rows,registry.KDHybrid);
 registry.KDHybrid=[{type:'list',refvar:'pathfindingMode'}];m.draw();
 assert.equal(m.rows,registry.KDHybrid);
 m.fail=true;assert.throws(()=>m.draw(),/drawing interrupted/);assert.equal(m.KDModConfigs,registry);
 m.fail=false;delete registry.KDHybrid;m.draw();assert(m.row('renderer'));
 m.KDModToggleTab='Other';m.draw();assert.equal(m.rows,registry.Other);
 assert(!m.buttons.size&&!m.notes.length);
});
test('native notes update after a click, report the real AA mode and avoid clicks on other tabs',async()=>{
 const running={...defaults,renderer:'native',samples:16};
 const m=menu(running,{info:{grid:2,samples:4,effectiveSamples:16,portraitAA:true}});
 assert.match(m.notes.join(' '),/16x hybrid/);
 assert.match(m.notes.join(' '),/488 MiB/);
 await m.click('samples');assert.equal(m.saved.samples,1);
 assert.match(m.notes.join(' '),/Saved/);
 await m.click('renderer');assert.equal(m.saved.renderer,'on12');
});
test('Linux graphics offers only PixiJS and Native Vulkan, including when startup fell back',async()=>{
 const native={...defaults,renderer:'native',samples:1,portraits:false};
 const m=menu(native,{nativeBackend:'vulkan',info:{adapter:'test GPU'}});
 assert.match(m.row('renderer').name,/Native Vulkan/);
 assert(!m.row('samples')&&!m.row('portraits'));
 assert.match(m.notes.join(' '),/X11 or XWayland/);
 assert.doesNotMatch(m.notes.join(' '),/DX11|AA/);
 await m.click('renderer');
 assert.equal(m.saved.renderer,'pixi');
 assert.doesNotMatch(m.row('renderer').name,/DX11/);
 await m.click('renderer');assert.equal(m.saved.renderer,'native');
 m.KDModConfigs.KDHybrid=[{refvar:'adaptiveFramePacing'}];
 m.draw();m.select('KDHybrid');assert.match(m.notes.join(' '),/Native Vulkan/);
 const fallback=menu({...native,renderer:'pixi'},{nativeBackend:'vulkan',requested:native});
 assert.match(fallback.notes.join(' '),/Vulkan unavailable. Using PixiJS/);
});
