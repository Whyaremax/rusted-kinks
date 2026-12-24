// SPDX-License-Identifier: MPL-2.0
// Targeted edits for KD 5.5.14. Adapted from Kinky Dungeon by Ada18980.
'use strict';
const {createHash}=require('node:crypto');

// Do not cache wardrobe definitions between rebuilds. Mods can add or
// replace definitions and translations without changing the object identity.
function wardrobe(s){
 const loop='for (let model of Object.entries(ModelDefs)) {';
 const parts=s.split(loop);
 if(parts.length!==5)return s;
 for(let i=1;i<parts.length;i++){
  // Only one definition can have a key equal to the selected top level.
  // Preserve the order and special-category rules in the other passes.
  const keys=i===3?
   '(typeof toplevel==="string" ? (Object.prototype.propertyIsEnumerable.call(ModelDefs,toplevel)?[toplevel]:[]) : Object.keys(ModelDefs))':
   'Object.keys(ModelDefs)';
  parts[i]='for (const modelKey of '+keys+') { const definition=ModelDefs[modelKey];'+
    parts[i].replaceAll('model[0]','modelKey').replaceAll('model[1]','definition');
 }
 return parts.join('');
}

// Pixi invalidates the vertex buffer on every update(), even if no vertex
// moved. Limit snapshots to four-vertex planes. The native renderer reads
// vertices directly and has a no-op update, so leave that path alone.
function updatePlane(buffer){
 const data=buffer.data;
 if(!rkFlatPlanes||KDSubmeshEditor||!(data instanceof Float32Array)||data.length!==8||
    !(buffer instanceof PIXI.Buffer)||buffer.update!==rkBufferUpdate){
  rkFlatPlanes?.delete(buffer);
  buffer.update();
  return;
 }
 const old=rkFlatPlanes.get(buffer);
 if(old&&old.id===buffer._updateID&&old.data===data){
  let i=0;
  while(i<8&&old.values[i]===data[i])i++;
  if(i===8)return;
 }
 buffer.update();
 rkFlatPlanes.set(buffer,{id:buffer._updateID,data,values:data.slice()});
}
function character(s){
 // Each character gets a fresh check. Active warps, the mesh editor and
 // modded pose handlers keep the original per-layer calls and priorities.
 const helpers='var rkWarpBase=ModelGetMaxMeshWarp,rkEditBase=KDSubmeshEditorApply,'+
  'rkFlatPlanes=PIXI.VERSION==="7.2.1"&&PIXI.Buffer?new WeakMap():null,'+
  'rkBufferUpdate=PIXI.Buffer?.prototype.update,rkUpdatePlane='+
  updatePlane.toString().replace(/\s*\n\s*/g,' ')+';';
 // Keep KD's independent rollback copy while textures load, avoiding
 // a temporary pair for each sprite.
 return s.replace('for (let entry of Container.SpriteList) {\n            oldSpriteList.set(entry[0], entry[1]);\n        }',
   'Container.SpriteList.forEach((sprite,key)=>{\n            oldSpriteList.set(key,sprite);\n        });')
  // Keep the game's draw functions and mod hooks intact. A refresh can
  // replace every child plane before KD discovers a pending texture.
  .replace('for (let sub of OldMesh.children)', 'for (let sub of OldMesh.children.slice())')
  .replace('let modified = ret == "Mod";',
   'const rkFrames=globalThis.RKModelFrames; if(rkFrames)ret=rkFrames.check(Container,ret,created); let modified = ret == "Mod";')
  .replace('if (Container.loadTimeIndex > 1 || created) {',
   'const rkHeld=rkFrames?.hold(Container,C); if (!rkHeld && (Container.loadTimeIndex > 1 || created)) {')
  .replace('if (Container.loadTimeIndex > 1) {',
   'if (rkHeld) { PIXI.BaseTexture.defaultOptions.scaleMode=oldBlend; } else if (Container.loadTimeIndex > 1) {')
  .replace('if (modified && !created) {','if (modified && !created) { rkFrames?.hold(Container,C);')
  .replace('RenderModelContainer(MC, C, containerID);',
   'RenderModelContainer(MC, C, containerID); rkFrames?.commit(Container);')
  .replace('if (StruggleAnimation) {',
   'if (StruggleAnimation) { const rkPoses=MC.Poses, rkIdle=!KDSubmeshEditor&&rkPoses&&ModelGetMaxMeshWarp===rkWarpBase&&KDSubmeshEditorApply===rkEditBase&&!Object.keys(rkPoses).some(p=>MeshWarps[p]);')
  .replace('let MaxWarp = ModelGetMaxMeshWarp(', 'let MaxWarp = rkIdle&&MC.Poses===rkPoses ? "" : ModelGetMaxMeshWarp(')
  .replace('buffer.update();','rkUpdatePlane(buffer);')+' '+helpers;
}

function tooltip(s){
 // Accumulate bounds as each line is drawn. Preserve the custom name offset
 // and both font metrics, without creating objects or spreading three arrays.
 return s.replace('let ttLines = [];','let ttMin=Infinity, ttMax=-Infinity, ttWidth=0;')
   .replace(/ttLines\.push\(\{ y: ([^,]+), w: ([^;]+) \}\);/g,
    'ttMin=Math.min(ttMin,$1); ttMax=Math.max(ttMax,$1); ttWidth=Math.max(ttWidth,$2);')
   .replace('Math.min(...ttLines.map((l) => l.y))','ttMin')
   .replace('Math.max(...ttLines.map((l) => l.y))','ttMax')
   .replace('Math.max(...ttLines.map((l) => l.w))','ttWidth');
}

function layerVisibility(s){
 // Some layers test the same pose list for both hiding and inclusion.
 // Keep one list only within this layer. Property and prefix checks can
 // run mod hooks, so discard it before crossing either of those paths.
 return s.replace('let prop = null;', 'let prop = null, rkPoseKeys;')
  .replaceAll('if (Model.Properties) {', 'if (Model.Properties) { rkPoseKeys=undefined;')
  .replace('if (Layer.HidePrefixPose) {', 'if (Layer.HidePrefixPose) { rkPoseKeys=undefined;')
  .replaceAll('for (let p of Object.keys(Poses)) {','for (let p of (rkPoseKeys??=Object.keys(Poses))) {');
}

function sprites(s){
 // Walk the same Map in insertion order, including deletes during callbacks.
 // Avoid allocating a pair for each sprite on every frame.
 return s.replace(/for \(let sprite of ([\w.]+)\.entries\(\)\) \{/, '$1.forEach((sprite,key)=>{')
  .replaceAll('sprite[0]','key').replaceAll('sprite[1]','sprite')
  .replace('    }\n    if (cull)','    });\n    if (cull)');
}

function mapSprites(s){
 // This earlier cull only removes objects attached to the game board.
 // Avoid an entry array and a drawn-map lookup for every HUD element.
 return s.replace(/for \(let sprite of kdpixisprites\.entries\(\)\) \{[\s\S]*?sprite\[1\]\.destroy\(\);\n +\}\n +\}/,block=>
  block.replace('for (let sprite of kdpixisprites.entries()) {','kdpixisprites.forEach((sprite,key)=>{')
   .replace('!kdSpritesDrawn.has(sprite[0]) && sprite[1] && sprite[1].parent == kdgameboard',
    'sprite && sprite.parent == kdgameboard && !kdSpritesDrawn.has(key)')
   .replaceAll('sprite[0]','key').replaceAll('sprite[1]','sprite')+');');
}

function models(s){
 // Keep clear() per frame, including when refresh is false. Drawn flags
 // must never survive until another frame. Both timeouts use the same count.
 return s.replace('for (let ent of KDCurrentModels.entries()) {',
  'const expire=Math.max(5000,KDModelContainerTimeout/MCNumber), trim=Math.max(1000,KDModelContainerContainerTimeout/MCNumber); KDCurrentModels.forEach((record,key)=>{')
 .replace('Math.max(5000, KDModelContainerTimeout / MCNumber)','expire')
 .replace('Math.max(1000, KDModelContainerContainerTimeout / MCNumber)','trim')
 .replaceAll('ent[0]','key').replaceAll('ent[1]','record')
 .replace('record.ContainersDrawn.clear();','if(record.ContainersDrawn.size)record.ContainersDrawn.clear();')
 .replace(/    \}\n\}$/,'    });\n}');
}

// Compare the same own enumerable keys without an array per key per draw.
// Only text checks both directions and ignores movement of unique labels.
function primitive(s){
 return s.replace('for (let p of Object.entries(kdprimitiveparams.get(id))) {',
   'const prior=kdprimitiveparams.get(id); for (const key in prior) { if (!Object.hasOwn(prior,key)) continue;')
  .replace('for (let p of Object.entries(Params)) {',
   'for (const key in Params) { if (!Object.hasOwn(Params,key)) continue;')
  .replace('Params[p[0]] != p[1]', 'Params[key] != prior[key]')
  .replace('par[p[0]] != p[1]', 'par[key] != Params[key]')
  .replaceAll("p[0] != 'X' && p[0] != 'Y'", "key != 'X' && key != 'Y'");
}

// A definition needs at least one additive enemy tag to be eligible.
// The dictionary usually has far fewer keys than an enemy's tag set.
// Read it live each call and leave the actual weighting in KD's order.
function eligible(s){
 const prefilter=`
 const rkFilter=tags instanceof Map && tags.size>3 &&
  Array.from(tags.keys()).every(t=>typeof t==='string' && !(t in Object.prototype));
 for (let restraint of KinkyDungeonRestraints) {
  if(rkFilter && restraint.enemyTags){
   const proto=Object.getPrototypeOf(restraint.enemyTags);
   if(proto===Object.prototype || proto===null){
    let found=false;
    for(const key of Object.getOwnPropertyNames(restraint.enemyTags)){
     if(tags.has(key)){found=true;break}
    }
    if(!found)continue;
   }
  }`;
 return s.replace('for (let restraint of KinkyDungeonRestraints) {',prefilter.replace(/\s*\n\s*/g,' '));
}

const changes=[
 ...require('./turn-view.js').changes,
 ['KDGetRestraintsEligible','3e7a53f3c496982d',eligible],
 // Observe KD's mod-adjusted light list and only the actors KD actually
 // draws. The shadow layer never changes vision, brightness or enemy AI.
 ['KDUpdateVision','dd22d463d6bbebb8',s=>s.replace('KDVisionUpdate = 0;',
  'globalThis.RKShadows?.capture(data); $&')],
 ['KinkyDungeonDrawEnemies','7a3405f7256ae162',s=>s
  .replace('{','{ const rkCasters=globalThis.RKShadows?.begin();')
  .replace('sprite = KDDrawEnemySprite(kdenemyboard, enemy, tx, ty, CamX, CamY);',
   '$& rkCasters?.push(tx,ty);')
  .replace('KDWasInDanger = KDInDanger;', '$& if(rkCasters)globalThis.RKShadows.draw(CamX,CamY);')],
 ['DrawTextVisKD','f226f22d96504261',primitive],
 ['FillRectKD','9f4302067b837e3e',primitive],
 ['DrawRectKD','363c851c2af6d288',primitive],
 ['FillCircleBarKD','06ae600fce6814f6',primitive],
 ['DrawCharacter','16aaebd012293682',character],
 // A loose mod mask can still be decoding when a forced RT is requested.
 // Let KDDrawRT use the source sprite so the normal load retry can see it.
 ['KDGetOrMakeRenderTexture','b184a37405c06de7',s=>s.replace('if (!baseTex)',
  'if (!baseTex || baseTex.rkLoading || (!baseTex.valid && baseTex.baseTexture?.resource?.source?.complete===false))')],
 ['ModelDrawLayer','2d5a4a0ee6a35833',layerVisibility],
 ['KDDraw','ab634df03270d7c1',s=>s.replace(
  'for (let [k, v] of Object.entries(options)) {',
  'for (let k of Object.keys(options)) { const v=options[k];')],
 ['KDDrawMap','50933e769ad7ff77',s=>s.replace(
  'if (KinkyDungeonVisionGet(RX, RY) > 0\n                    && (KinkyDungeonTilesGet(loc) && rows[RY][RX] == "A" || KinkyDungeonTilesGet(loc) && rows[RY][RX] == "M")',
  'if ((rows[RY][RX] == "A" || rows[RY][RX] == "M")\n                    && KinkyDungeonVisionGet(RX, RY) > 0 && KinkyDungeonTilesGet(loc)')],
 ['KDCullModelContainers','c7139c8b409ca665',models],
 ['KDCullModelContainerContainer','17cabde00588cc63',sprites],
 ['KDCullSprites','2466341671bc8cc3',sprites],
 ['KDCullSpritesList','921b39ff948b9c7a',sprites],
 ['KinkyDungeonDrawEnemiesHP','008e95374811a0c3',tooltip],
 // Empty objects are truthy. Retain the original timeout for failed loads.
 ['KinkyDungeonDrawGame','5b88885d6511c0a6',s=>mapSprites(s).replace(
  'Object.values(KDAssetsLoading).length > 0 || KDAtlasesLoading',
  'Object.keys(KDAssetsLoading).length || Object.keys(KDAtlasesLoading).length')],
 ['KDUpdateModelList','30afe7c432f63fae',wardrobe],
];
function plan(source,nested=[]){
 const edits=nested.slice();
 for(const [name,expected,edit] of changes){
  const start=source.indexOf('\nfunction '+name+'(')+1;
  if(!start)continue;
  const end=source.indexOf('\n}',start)+2;
  if(end<=start)continue;
  let text=source.slice(start,end).toString('utf8').replace(/\r/g,'');
  if(createHash('sha256').update(text).digest('hex').slice(0,16)!==expected)continue;
  // KinkyDungeonDrawGame contains two autosaves. Verify the original
  // function first, then fold nested edits into its replacement. Keep
  // offsets in bytes until decoding each slice, including non-ASCII KD text.
  const inside=nested.filter(([at])=>at>=start&&at<end);
  if(inside.length){
   let from=start;
   text='';
   for(const change of inside.sort((a,b)=>a[0]-b[0])){
    const [at,to,replacement]=change;
    if(at<from||to>end)throw Error('Overlapping KD edits in '+name);
    text+=source.slice(from,at).toString('utf8')+replacement;
    from=to;
    edits.splice(edits.indexOf(change),1);
   }
   text=(text+source.slice(from,end).toString('utf8')).replace(/\r/g,'');
  }
  edits.push([start,end,edit(text)]);
 }
 return edits;
}
module.exports=function patch(source){
 const edits=plan(source);
 let result='',from=0;
 for(const [start,end,changed] of edits.sort((a,b)=>a[0]-b[0])){
  result+=source.slice(from,start)+changed;
  from=end;
 }
 return result+source.slice(from);
};
module.exports.plan=plan;
