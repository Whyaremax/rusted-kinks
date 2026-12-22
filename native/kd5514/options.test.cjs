// SPDX-License-Identifier: MIT
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {preferences,defaults,validate,effective,page}=require('./overlay/app/rusted-kinks/options.cjs');
const html=['Game/pixi.min.js','Scripts/lib/pixi-filters.js','./kd-hybrid/kd-hybrid-bootstrap.js','./KDRegions5514.js',
 './out/main.js','./KDPlay5514.js','./kd5514-turns.js','./other-mod.js'].map(s=>'<script src="'+s+'"></script>').join('');
test('keep third-party integrations, load one graphics backend and gate turns',()=>{
 for(const renderer of ['native','pixi','on12']){
  const s=page(html,{...defaults,renderer,profile:'battery'});
  assert.equal(s.includes('Game/pixi.min.js'),renderer!=='native');
  assert.equal(s.includes('rusted-kinks/scene.js'),renderer==='native');
  assert.equal(s.includes('rusted-kinks/KDRegions5514.js'),renderer!=='native');
  assert.equal(s.split('rusted-kinks/power.js" data-mode="battery"').length,2);
  assert.equal(s.split('rusted-kinks/mod-compat.js').length,2);
  assert(s.indexOf('out/main.js')<s.indexOf('rusted-kinks/mod-compat.js'));
  assert(s.indexOf('rusted-kinks/mod-compat.js')<s.indexOf('rusted-kinks/power.js'));
  assert.equal(s.includes('rusted-kinks/KDPlay5514.js'),renderer!=='native');
  assert.equal(s.split('rusted-kinks/models.js').length,2);
  assert(s.indexOf('out/main.js')<s.indexOf('rusted-kinks/models.js'));
  assert.equal(s.split('kd5514-turns.js').length,2);
  assert.equal(s.split('rusted-kinks/turn-view.js').length,2);
  assert.equal(s.split('rusted-kinks/shadows.js').length,2);
  assert.equal(s.split('rusted-kinks/path-light.js').length,2);
  assert(s.indexOf('rusted-kinks/path-light.js')<s.indexOf('rusted-kinks/shadows.js'));
  assert(s.indexOf('rusted-kinks/shadows.js')<s.indexOf('rusted-kinks/settings.js'));
  assert(s.indexOf('kd5514-turns.js')<s.indexOf('rusted-kinks/turn-view.js'));
  assert(s.indexOf('rusted-kinks/turn-view.js')<s.indexOf('rusted-kinks/settings.js'));
  assert(s.includes('other-mod.js')&&s.includes('kd-hybrid-bootstrap.js'));
  assert(s.indexOf('out/main.js')<s.indexOf('rusted-kinks/settings.js'));
 }
 const basic=page(html,{...defaults,turns:false});
 assert(!basic.includes('kd5514-turns.js'));
 assert(basic.includes('rusted-kinks/turn-view.js'));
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
 const {aggressiveTurns,...old}=chosen;
 assert.equal(aggressiveTurns,false);
 assert.deepEqual(validate(old),chosen);
 assert.throws(()=>validate({...old,aggressiveTurns:1}));
 p.save({...old,turns:false,aggressiveTurns:true});
 assert.deepEqual(preferences(dir).read(),{...old,turns:false,aggressiveTurns:true});
 p.save(chosen);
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
test('2D lighting migrates old preferences and changes live only on successful save',async()=>{
 const {shadows,...old}=defaults;
 assert.equal(shadows,'ray');
 assert.equal(validate(old).shadows,'ray');
 for(const profile of ['laptop','battery'])assert.equal(validate({...old,profile}).shadows,'off');
 assert.throws(()=>validate({...old,shadows:'unsupported'}));
 for(const renderer of ['pixi','native','on12']){
  const m=menu({...defaults,renderer}),seen=[];
  m.window.RKShadows={setMode(v){seen.push(v);return v}};
  assert.match(m.row('shadows').name,/Ray traced/);
  for(const mode of ['path','off','ray']){
   await m.click('shadows');assert.equal(m.saved.shadows,mode);
   assert.equal(seen.at(-1),mode);assert(m.notes.includes('Lighting updated.'));
  }
  m.window.rustedGraphics.save=async()=>{throw Error('failed')};
  await m.click('shadows');assert.deepEqual(seen,['path','off','ray']);
  assert.match(m.row('shadows').name,/Ray traced/);
 }
});
test('Aggresive turn optimization applies after saving with ordinary optimizations off or on',async()=>{
 for(const nativeBackend of ['vulkan','dx11'])for(const turns of [false,true]){
  const m=menu({...defaults,turns},{nativeBackend}),seen=[];
  m.window.RKTurnView={setEnabled(value){seen.push(value);return value}};
  m.select('Performance');
  const row=m.row('aggressiveTurns');
  assert.equal(m.rows[2],row);
  assert.equal(row.name,'Aggresive turn optimization  Off');
  assert(!row.block());
  assert(m.notes.join(' ').includes("Only update game inside your view, helps with each turn's delay. Maybe break some mods in the process."));
  let saved;
  m.window.rustedGraphics.save=x=>new Promise(resolve=>{saved=()=>resolve(x)});
  row.click();assert(row.block());assert.deepEqual(seen,[]);
  saved();await new Promise(setImmediate);m.draw();
  assert.deepEqual(seen,[true]);assert.equal(row.name,'Aggresive turn optimization  On');
  assert(m.notes.includes('Saved. Applies on your next turn.'));
  assert(!m.notes.some(note=>note.includes('Restart')));
  m.window.rustedGraphics.save=async x=>(m.saved=x);
  await m.click('turns');assert.equal(m.saved.turns,!turns);
  assert.equal(m.saved.aggressiveTurns,true);
  await m.click('aggressiveTurns');
  assert.equal(m.saved.turns,!turns);assert.equal(m.saved.aggressiveTurns,false);
  assert.deepEqual(seen,[true,false]);assert(m.notes.includes('Saved. Restart KD to apply.'));
 }
});
test('unsaved turn changes never reach the active game and a missing hook requests a restart',async()=>{
 const m=menu();
 m.select('Performance');
 const save=m.window.rustedGraphics.save;
 const seen=[];
 m.window.RKTurnView={setEnabled(value){seen.push(value);return value}};
 m.window.rustedGraphics.save=async()=>{throw Error('disk error')};
 await m.click('aggressiveTurns');
 assert.deepEqual(seen,[]);assert(m.notes.includes('Could not save. Try again.'));
 assert.match(m.row('aggressiveTurns').name,/Off$/);
 delete m.window.RKTurnView;
 m.window.rustedGraphics.save=save;
 await m.click('aggressiveTurns');assert.equal(m.saved.aggressiveTurns,true);
 assert(m.notes.includes('Saved. Restart KD to apply.'));
});
test('graphics and performance folders preserve independent preferences and gate portrait AA',async()=>{
 const m=menu(defaults,{info:{msaaMask:15,maxSide:16384,aaBytes:2**30,samples:2}});
 assert(!m.buttons.has('RKFolder_KDHybrid'));
 assert(m.row('samples').block());await m.click('renderer');
 assert.equal(m.saved.renderer,'native');assert(!m.row('portraits').block());
 for(const samples of [4,8,'ss2','ss3','ss4',1]){await m.click('samples');assert.equal(m.saved.samples,samples)}
 assert(m.row('portraits').block());
 m.select('Performance');assert(!m.row('samples'));
 await m.click('profile');await m.click('turns');
 assert.equal(m.saved.profile,'laptop');assert.equal(m.saved.turns,false);
 assert.match(m.notes.join(' '),/Restart/);
 m.select('Graphics');assert(!m.row('profile'));assert(m.row('portraits').block());
});
test('old profiles keep normal pacing and only native desktop offers higher caps',async()=>{
 const {fps,idleFrames,...old}={...defaults,renderer:'native'};
 assert.deepEqual(validate(old),{...old,fps:60,idleFrames:false});
 assert.throws(()=>validate({...old,fps:5000}));
 assert.throws(()=>validate({...old,idleFrames:1}));
 const m=menu(validate(old));m.select('Performance');
 for(const n of [90,120,144,0,60]){await m.click('fps');assert.equal(m.saved.fps,n)}
 await m.click('idleFrames');assert.equal(m.saved.idleFrames,true);
 await m.click('idleFrames');assert.equal(validate(m.saved).idleFrames,'deep');
 assert.match(m.row('idleFrames').name,/Deep/);
 await m.click('idleFrames');assert.equal(m.saved.idleFrames,false);
 await m.click('profile');assert(m.row('fps').block());
 const linux=menu(defaults,{nativeBackend:'vulkan'});linux.select('Performance');
 for(const key of ['fps','idleFrames','meter'])assert(!linux.row(key));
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
 const m=menu(running,{info:{grid:1,samples:8,msaaMask:15,maxSide:16384,aaBytes:2**30,portraitAA:true}});
 assert.match(m.notes.join(' '),/8x MSAA/);
 assert.match(m.notes.join(' '),/244 MiB/);
 assert.match(m.notes.join(' '),/limited by device/);
 await m.click('samples');assert.equal(m.saved.samples,'ss2');
 assert.match(m.notes.join(' '),/Saved/);
 await m.click('renderer');assert.equal(m.saved.renderer,'on12');
});
test('Linux graphics offers only PixiJS and Native Vulkan, including when startup fell back',async()=>{
 const native={...defaults,renderer:'native',samples:1,portraits:false};
 const m=menu(native,{nativeBackend:'vulkan',info:{adapter:'test GPU',samples:1,msaaMask:5,maxSide:32768,aaBytes:2**30}});
 assert.match(m.row('renderer').name,/Native Vulkan/);
 assert(m.row('samples')&&!m.row('portraits'));
 assert.match(m.notes.join(' '),/X11 or XWayland/);
 assert.doesNotMatch(m.notes.join(' '),/DX11/);
 await m.click('samples');assert.equal(m.saved.samples,4);
 await m.click('samples');assert.equal(m.saved.samples,'ss2');
 await m.click('renderer');
 assert.equal(m.saved.renderer,'pixi');
 assert.doesNotMatch(m.row('renderer').name,/DX11/);
 await m.click('renderer');assert.equal(m.saved.renderer,'native');
 m.KDModConfigs.KDHybrid=[{refvar:'adaptiveFramePacing'}];
 m.draw();m.select('KDHybrid');assert.match(m.notes.join(' '),/Native Vulkan/);
 const fallback=menu({...native,renderer:'pixi'},{nativeBackend:'vulkan',requested:native});
 assert.match(fallback.notes.join(' '),/Vulkan unavailable. Using PixiJS/);
});
test('MSAA skips driver gaps before square SSAA grids, stops at memory limit, then off',async()=>{
 const running={...defaults,renderer:'native',samples:1};
 const info={msaaMask:1|2|8,maxSide:16384,aaBytes:288000000,samples:1};
 const m=menu(running,{info});
 for(const value of [2,8,'ss2','ss3',1]){
  await m.click('samples');assert.equal(m.saved.samples,value);
  if(typeof value==='string'){
   assert.match(m.row('samples').name,/SSAA/);assert(m.row('portraits').block());
  }
 }
});
test('Battery saver disables AA at launch and preserves the requested settings on disk',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rk-battery-'));
 const p=preferences(dir);
 t.after(()=>{fs.rmSync(path.join(dir,'rusted-kinks.graphics.json'),{force:true});fs.rmdirSync(dir)});
 for(const renderer of ['native','pixi','on12']){
  const chosen={...defaults,renderer,samples:'ss3',profile:'battery',fps:144,bc7:true,idleFrames:true,leanUI:false};
  p.save(chosen);
  assert.deepEqual(effective(Object.freeze(p.read())),{...chosen,samples:1,portraits:false});
  assert.deepEqual(p.read(),chosen);
  for(const profile of ['desktop','laptop']){
   const restored={...p.read(),profile};
   assert.deepEqual(effective(restored),restored);
  }
 }
 assert.throws(()=>effective({...defaults,profile:'battery',samples:'ss0'}));
});
test('Battery saver explains active limits with no spurious restart or hardware warnings',async()=>{
 const requested={...defaults,renderer:'native',profile:'battery',samples:4,fps:120};
 const info={msaaMask:7,maxSide:16384,aaBytes:2**30,samples:1,portraitAA:false};
 const m=menu(effective(requested),{requested,info});
 assert.match(m.notes.join(' '),/Battery saver turns off AA/);
 assert.doesNotMatch(m.notes.join(' '),/limited by device|Saved\. Restart|AA buffer/);
 for(const key of ['samples','portraits']){
  assert(m.row(key).block());assert.match(m.row(key).name,/Off/);
  await m.click(key);assert.equal(m.saved,undefined);
 }
 m.select('Performance');
 assert.match(m.row('profile').name,/Battery saver/);
 assert.match(m.row('fps').name,/30 FPS/);
 assert.match(m.notes.join(' '),/10 FPS when idle/);
 assert(m.row('fps').block());
 await m.click('turns');
 assert.equal(m.saved.samples,4);assert.equal(m.saved.portraits,true);assert.equal(m.saved.fps,120);
 await m.click('profile');
 assert.equal(m.saved.profile,'desktop');assert.match(m.row('fps').name,/120 FPS/);
 m.select('Graphics');
 assert.match(m.row('samples').name,/4x MSAA/);assert.match(m.row('portraits').name,/On/);
 assert(!m.row('samples').block());assert(!m.row('portraits').block());
});
test('Battery saver is discoverable for Pixi and Vulkan and reports their frame limits',async()=>{
 for(const nativeBackend of ['dx11','vulkan']){
  const m=menu(defaults,{nativeBackend});
  assert.match(m.notes.join(' '),/Performance > Profile for Battery saver/);
  m.select('Performance');await m.click('profile');await m.click('profile');
  assert.equal(m.saved.profile,'battery');
  assert.match(m.notes.join(' '),/2000 x 1000 canvas with AA off/);
  assert.match(m.notes.join(' '),/10 FPS/);
  if(nativeBackend==='dx11')assert.match(m.row('fps').name,/30 FPS/);
  else assert.match(m.notes.join(' '),/30 FPS/);
 }
});
test('grid limits follow profile changes and the driver maximum',async()=>{
 const running={...defaults,renderer:'native',profile:'laptop',samples:'ss8'};
 const info={msaaMask:1,maxSide:16384,aaBytes:2**30,samples:1,grid:8};
 const m=menu(running,{info});
 assert.match(m.notes.join(' '),/64x SSAA/);
 m.select('Performance');await m.click('profile');
 assert.equal(m.saved.profile,'battery');assert.equal(m.saved.samples,'ss8');
 await m.click('profile');assert.equal(m.saved.profile,'desktop');
 assert.equal(m.saved.samples,'ss4');m.select('Graphics');
 await m.click('samples');assert.equal(m.saved.samples,1);
 assert.throws(()=>validate({...running,samples:'ss0'}));
 assert.throws(()=>validate({...running,samples:'ss2.5'}));
});
test('BC7 is opt-in with a noise warning, support check and old preference migration',async()=>{
 const {bc7,...old}={...defaults,samples:'ss2',renderer:'native'};
 assert.equal(bc7,false);
 assert.deepEqual(validate(old),{...old,bc7:false});
 assert.throws(()=>validate({...old,bc7:'false'}));
 assert(menu().row('bc7').block());
 for(const nativeBackend of ['dx11','vulkan']){
  const m=menu({...old,bc7:false},{nativeBackend,info:{bc7Supported:1}});
  assert.match(m.notes.join(' '),/with this setting you may have improved vram usage but in exchange, image will be noisy/);
  await m.click('bc7');assert.equal(m.saved.bc7,true);assert.equal(m.saved.samples,'ss2');
  await m.click('bc7');assert.equal(m.saved.bc7,false);
  const gpu={nativeBackend,info:{bc7Supported:0}};
  assert(menu({...old,bc7:false},gpu).row('bc7').block());
  const restored=menu({...old,bc7:true},gpu);
  assert.match(restored.notes.join(' '),/BC7 unavailable/);
  await restored.click('bc7');assert.equal(restored.saved.bc7,false);
 }
});
test('low memory UI preserves older preferences and can be toggled for DX11',async()=>{
 const {leanUI,...old}={...defaults,renderer:'native',bc7:true,samples:'ss2'};
 assert.equal(leanUI,true);
 const current=validate(old);
 assert.deepEqual(current,{...old,leanUI:true});
 assert.throws(()=>validate({...old,leanUI:0}));
 const native=menu(current);native.select('Performance');
 assert.match(native.row('leanUI').name,/On/);
 await native.click('leanUI');
 assert.equal(native.saved.leanUI,false);assert.equal(native.saved.bc7,true);assert.equal(native.saved.samples,'ss2');
 const pixi=menu();pixi.select('Performance');assert(pixi.row('leanUI').block());
 const linux=menu(current,{nativeBackend:'vulkan'});linux.select('Performance');assert(!linux.row('leanUI'));
});

test('Windows switches among all five renderers without overwriting DX11 preferences',async()=>{
 const m=menu(defaults,{windows:true,nativeBackend:'dx11'});
 for(const renderer of ['native','on12','dx12','vulkan','pixi']){
  await m.click('renderer');assert.equal(m.saved.renderer,renderer);
  assert.equal(m.saved.portraits,true);
 }
 for(const renderer of ['dx12','vulkan']){
  const requested={...defaults,renderer,samples:'ss2'};
  const running=effective(requested);
  assert.equal(running.portraits,false);assert.equal(requested.portraits,true);
  assert.equal(running.samples,renderer==='dx12'?1:'ss2');
  const active=menu(running,{requested,windows:true,nativeBackend:renderer,
   info:{samples:1,grid:renderer==='dx12'?1:2,msaaMask:7,maxSide:16384,aaBytes:2**30}});
  assert.match(active.row('renderer').name,renderer==='dx12'?/Native DX12/:/Native Vulkan/);
  assert(active.row('portraits').block());
  active.select('Performance');assert(!active.row('idleFrames').block());
  assert(active.row('meter').block());
  active.select('Graphics');
  if(renderer==='dx12'){
   for(const n of [1,2,4,1]){await active.click('samples');assert.equal(active.saved.samples,n)}
  }
 }
});
