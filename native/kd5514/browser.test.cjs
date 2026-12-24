// SPDX-License-Identifier: MIT
// Use the packaged browser script and the user's own KD functions.
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {webcrypto}=require('node:crypto');
const {webServer}=require('./browser/web.cjs');
const patch=require('./overlay/app/rusted-kinks/frame-patches.cjs');
const file=process.env.KD_GAME_JS||path.resolve(__dirname,'../../../../resources/app/out/main.js');
const kit=process.env.RK_WEB_KIT;
const opt=!kit||!fs.existsSync(file)?{skip:'Set RK_WEB_KIT to the extracted kit and KD_GAME_JS to out/main.js'}:{};
const script=opt.skip?null:new vm.Script(fs.readFileSync(path.join(kit,'browser.js'),'utf8'));
const bytes=opt.skip?null:fs.readFileSync(file);
const edits=opt.skip?[]:patch.plan(bytes);
function context(preferences={}){
 const key='RustedKinksBrowser';
 const env=vm.createContext({
  crypto:webcrypto,TextEncoder,atob,document:{currentScript:null},
  PIXI:{VERSION:'7.2.1'},PIXIapp:{renderer:{context:{webGLVersion:1}}},
  KDModSettings:{other:{value:123}},KDModConfigs:{},KDDrawModConfigs(){},
  addTextKey(){},HasText(){return true},TextGet(){return '5.5.14'},
  ModelGetMaxMeshWarp(){},KDSubmeshEditorApply(){},
  localStorage:{getItem:()=>JSON.stringify({[key]:preferences})}
 });
 env.window=env;
 for(const [start,end] of edits)vm.runInContext(bytes.subarray(start,end).toString(),env);
 return env;
}
test('browser edits match the desktop planner and duplicate imports do nothing',opt,async()=>{
 const env=context(),desktop=context();
 await script.runInContext(env);
 const api=env.RKBrowser;
 assert.deepEqual([...api.errors],[]);
 assert.equal(api.ready,true);
 assert.ok(api.installed.includes('KDGetRestraintsEligible'));
 assert.equal(edits.length,api.installed.length);
 for(const [,,replacement] of edits)vm.runInContext(replacement,desktop);
 for(const name of api.installed)assert.equal(String(env[name]),String(desktop[name]),name);
 const draw=env.KDDrawModConfigs;
 await script.runInContext(env);
 assert.equal(env.KDDrawModConfigs,draw);
 assert.equal(env.RKBrowser,api);
 assert.equal(env.KD5514Turns.wasm,true);
 assert.equal(env.RKTurnView.stats().enabled,false);
 env.KDModConfigs.RustedKinksBrowser[3].click();
 assert.equal(env.KDModSettings.RustedKinksBrowser.aggressiveTurns,true);
 assert.equal(env.KDModSettings.other.value,123);
 assert.equal(env.RKTurnView.stats().enabled,true);
});
test('foreign hooks before and during hashing keep the entire affected groups untouched',opt,async()=>{
 const env=context({aggressiveTurns:true,shadows:'path',turns:false});
 const sight=env.KinkyDungeonMakeVisionMap,enemies=env.KinkyDungeonDrawEnemies;
 const mod=()=>42;
 env.KDUpdateEffectTiles=mod;
 const ready=script.runInContext(env);
 env.KDUpdateVision=mod;
 await ready;
 assert.deepEqual([...env.RKBrowser.errors],[]);
 assert.equal(env.RKBrowser.installed.length,17);
 assert.ok(env.RKBrowser.installed.includes('KDGetRestraintsEligible'));
 assert.equal(env.KDUpdateEffectTiles,mod);
 assert.equal(env.KDUpdateVision,mod);
 assert.equal(env.KinkyDungeonMakeVisionMap,sight);
 assert.equal(env.KinkyDungeonDrawEnemies,enemies);
 assert.equal(env.RKBrowser.running.shadows,'off');
 assert.equal(env.RKBrowser.running.aggressiveTurns,false);
 assert.equal(env.KD5514Turns,undefined);
 assert(env.KDModConfigs.RustedKinksBrowser[2].block());
 assert(env.KDModConfigs.RustedKinksBrowser[3].block());
});
test('auto load waits for the version text before checking the game',opt,async()=>{
 const env=context();
 const versions=['[NotFound] KDVersionStr','KDVersionStr','5.5.14'];
 env.TextGet=()=>versions.shift();
 env.setTimeout=fn=>queueMicrotask(fn);
 await script.runInContext(env);
 assert(env.RKBrowser.ready);
 assert.equal(env.RKBrowser.version,'5.5.14');
});
test('unknown versions and desktop installs exit before installing hooks',opt,async()=>{
 for(const extra of [{TextGet:()=>'5.5.140'},{PIXI:{VERSION:'8.0.0'}},{rustedGraphics:{}}]){
  const env=Object.assign(context(),extra);
  const draw=env.KDDrawModConfigs;
  await script.runInContext(env);
  assert.equal(env.RKBrowser,undefined);
  assert.equal(env.KDDrawModConfigs,draw);
 }
});
test('unavailable WebCrypto and WebAssembly leave JS and the regular menu usable',opt,async()=>{
 const env=Object.assign(context(),{crypto:undefined,WebAssembly:undefined});
 const vision=env.KDUpdateVision;
 await script.runInContext(env);
 assert.deepEqual([...env.RKBrowser.errors],[]);
 assert.equal(env.RKBrowser.installed.length,0);
 assert.equal(env.KDUpdateVision,vision);
 assert.equal(env.KD5514Turns.wasm,false);
 assert(env.RKBrowser.ready);
 assert(env.KDModConfigs.RustedKinksBrowser[2].block());
});
test('launcher serves only local, read-only game assets and removes desktop scripts',opt,async t=>{
 const server=webServer(path.resolve(path.dirname(file),'../../..'),kit);
 await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 function get(url,headers={},method='GET'){
  return new Promise((resolve,reject)=>{
   http.request({host:'127.0.0.1',port:server.address().port,path:url,headers,method},res=>{
    let body='';
    res.setEncoding('utf8').on('data',chunk=>body+=chunk).on('end',()=>resolve([res.statusCode,body]));
   }).on('error',reject).end();
  });
 }
 const [status,html]=await get('/');
 assert.equal(status,200);
 assert.match(html,/\/regions\.js.*out\/main\.js.*\/browser\.js/);
 assert.doesNotMatch(html,/rusted-kinks\/|electron\.js/);
 const [,js]=await get('/out/main.js');
 assert(js.includes('if (VersionMajor < 0 && HasText("KDVersionStr")) {'));
 assert(!js.includes('if ((!KDGetAPI() && !TestMode))'));
 assert.equal((await get('/Game/pixi.min.js',{},'HEAD'))[0],200);
 for(const url of ['/Game/%2e%2e/package.json','/Game/..%5cpackage.json','/package.json','/Mods/a.zip',
  '/UserData/save.json','/rusted-kinks/page.js','/web.cjs','/%GG'])
  assert.equal((await get(url))[0],404,url);
 assert.equal((await get('/',{Origin:'https://example.org'}))[0],403);
 assert.equal((await get('/',{Host:'example.org'}))[0],403);
 assert.equal((await get('/',{},'POST'))[0],405);
});
