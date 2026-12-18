// SPDX-License-Identifier: MIT
// Optional, uses a disposable Chrome profile, the extracted launcher and an
// owned game. "zip" and "manual" use KD's own page, bundle and importer.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {RK_BROWSER_GAME:game,RK_WEB_KIT:kit,RK_BROWSER_FIXTURE:fixture}=process.env;
const {webServer}=require(path.resolve(kit,'web.cjs'));
const mod=path.resolve(__dirname,'../../../edge/Rusted-Kinks-edge-KD-5.5.14-Browser.zip');
const mode=process.argv[2]||'launcher';
assert(['launcher','zip','manual'].includes(mode));
async function run(){
 const server=webServer(game);
 let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--proxy-server=127.0.0.1:1',
   '--enable-gpu','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  const page=await browser.newPage({viewport:{width:1200,height:600}});
  const errors=[];
  page.on('pageerror',e=>{if(errors.length<5)console.error(e.message.slice(0,190));errors.push(e.message)});
  page.on('dialog',d=>d.dismiss());
  page.on('crash',()=>console.error('Chrome renderer crashed'));
  page.on('console',m=>{if(/Rusted Kinks|Error while loading|^Uncaught|context lost/i.test(m.text()))console.log(m.text().slice(0,200))});
  page.setDefaultTimeout(60000);
  if(mode!=='launcher'){
   for(const name of ['index.html','out/main.js']){
    await page.route(url+'/'+(name==='index.html'?'':name),route=>
     route.fulfill({path:path.join(game,'resources','app',name)}));
   }
  }
  await page.addInitScript(mode=>{
   if(mode==='zip'&&localStorage.KDToggles==null)localStorage.KDToggles=JSON.stringify({MobileTextures:true,ModCompat:true,AutoLoadMods:true});
   if(localStorage.KDModSettings==null)localStorage.KDModSettings=JSON.stringify({otherMod:{untouched:42}});
  },mode);
  await page.goto(url);
  console.log('WebGL',await page.evaluate(()=>{
   const gl=PIXIapp.renderer.gl,info=gl.getExtension('WEBGL_debug_renderer_info');
   return gl.getParameter(info?.UNMASKED_RENDERER_WEBGL??gl.RENDERER);
  }));
  const gameReady="typeof KDLoadingFinishedSet!=='undefined'&&KDLoadingFinishedSet&&HasText('KDVersionStr')&&!KDAwaitingModLoad"+
   (mode==='launcher'?'&&VersionMajor===5&&VersionMinor===5&&VersionPatch===14':'');
  async function waitForGame(){
   try{await page.waitForFunction(gameReady,undefined,{timeout:35000})}
   catch(e){
    console.error('Load state',await page.evaluate("({done:KDLoadingDone,max:KDLoadingMax,version:VersionMajor,waiting:KDAwaitingModLoad,finished:KDLoadingFinishedSet,state:KinkyDungeonState,mod:globalThis.RKBrowser?.ready,errors:globalThis.RKBrowser?.errors})"));
    throw e;
   }
  }
  await waitForGame();
  console.log('ready',mode,await page.evaluate("[TextGet('KDVersionStr'),PIXI.VERSION,KinkyDungeonState,KDToggles.ModCompat]"));
  async function importZip(){
   assert.equal(await page.evaluate('!!globalThis.RKBrowser'),false);
   const choose=page.waitForEvent('filechooser');
   await page.evaluate('getFileInput()');
   await (await choose).setFiles(mod);
   await page.waitForFunction("KDModLoadOrder.length>0 && !KDLoading");
   if(mode==='zip')await page.waitForFunction("getOnlineModNameList().length>0");
   await page.evaluate('KDExecuteMods()');
  }
  if(mode!=='launcher')await importZip();
  await page.waitForFunction('globalThis.RKBrowser?.ready||globalThis.RKBrowser?.errors.length');
  const report=await page.evaluate('({api:RKBrowser,turns:window.KD5514Turns,compat:!!window.KDLegacyCompat,features:[typeof KDDirtyStats,typeof KDPlayStats,typeof KDModelReuseStats,typeof RKAtlasStats,typeof RKTexturePoolStats]})');
  console.log({hooks:report.api.installed.length,skipped:report.api.skipped,errors:report.api.errors,
   turns:report.turns?.installed.length,wasm:report.turns?.wasm,features:report.features});
  assert(report.api.ready);
  assert.deepEqual(report.api.errors,[]);
  assert.equal(report.api.local,mode==='launcher');
  assert.equal(report.api.installed.length,28);
  assert(report.turns.installed.includes('KinkyDungeonFindPath'));
  assert(report.turns.wasm);
  assert(report.features.slice(1).every(t=>t==='function'));
  if(mode==='launcher')assert.equal(report.features[0],'function');
  else assert(report.compat);
  await page.evaluate("KinkyDungeonState='ModConfig';KDModToggleTab='RustedKinksBrowser'");
  await page.waitForFunction("!!(KDButtonsCache.KBBackOptions||KDLastButtonsCache.KBBackOptions)");
  await page.screenshot({path:path.join(kit,'..',mode+'-settings.png')});
  assert(await page.evaluate("KDClickButton('KBBackOptions')"));
  if(fixture){
   const source=fs.readFileSync(fixture,'utf8');
   await page.evaluate("(async()=>{KinkyDungeonState='Menu';await "+source+"(0,'sample');KinkyDungeonDrawState='Game';})()");
   await page.waitForTimeout(450);
   const gameplay=await page.evaluate(()=>{
    const rows=KDModConfigs.RustedKinksBrowser;
    const tick=KinkyDungeonCurrentTick;
    rows[2].click();rows[3].click();
    KDTorch(KDPlayer().x+1,KDPlayer().y-1,null,{});
    for(let i=0;i<4;i++){
     KinkyDungeonAdvanceTime(1,false,true);
     KDUpdateVision(KinkyDungeonCamX,KinkyDungeonCamY,0,0);
     KinkyDungeonDrawEnemies(0,0,KinkyDungeonCamX,KinkyDungeonCamY);
    }
    // A broad frontier exercises the queue even on a quiet turn.
    const {Grid,GridWidth:w,GridHeight:h}=KDMapData;
    const allTiles=[...new Set(Grid)].join('');
    KinkyDungeonFindPath(Math.floor(w/2),Math.floor(h/2),1,1,false,false,true,allTiles,
     false,false,false,undefined,false,()=>0);
    return {tick,now:KinkyDungeonCurrentTick,lighting:RKShadows.stats(),view:RKTurnView.stats(),
     path:KD5514Turns.wasmStats,portrait:window.KDPlayStats?.(),settings:KDModSettings.otherMod};
   });
   console.log(JSON.stringify(gameplay));
   assert(gameplay.now>gameplay.tick);
   assert.equal(gameplay.lighting.mode,'path');
   assert.equal(gameplay.lighting.errors,0);
   assert(gameplay.path.pops>0);
   assert.equal(gameplay.portrait.errors,0);
   assert(gameplay.view.enabled);
   assert.equal(gameplay.settings.untouched,42);
   await page.evaluate("KinkyDungeonState='ModConfig';KDModToggleTab='RustedKinksBrowser'");
   await page.waitForFunction("!!(KDButtonsCache.KBBackOptions||KDLastButtonsCache.KBBackOptions)");
   assert(await page.evaluate("KDClickButton(KDModConfigs.RustedKinksBrowser[0].name)&&KDClickButton('KBBackOptions')"));
   // Exercise the launcher's version check with a deliberately late CSV.
   if(mode==='launcher')await page.route('**/Text_KinkyDungeon.csv*',async route=>{
    await new Promise(resolve=>setTimeout(resolve,350));
    await route.continue();
   });
   await page.reload();
   await waitForGame();
   if(mode==='manual'&&!await page.evaluate('!!globalThis.RKBrowser'))await importZip();
   await page.waitForFunction("globalThis.RKBrowser?.ready");
   const after=await page.evaluate("({running:RKBrowser.running,errors:RKBrowser.errors,other:KDModSettings.otherMod,power:window.KDPlayPower?.mode})");
   console.log('reloaded',after);
   assert.deepEqual(after.running,{profile:'Laptop',shadows:'path',aggressiveTurns:true,turns:true});
   assert.equal(after.power,'laptop');
   assert.equal(after.other.untouched,42);
   assert.deepEqual(after.errors,[]);
  }
  assert.deepEqual(errors.slice(0,3),[]);
 }finally{await browser?.close();server.closeAllConnections();server.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
