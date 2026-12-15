// SPDX-License-Identifier: MPL-2.0
// Only called for checked KD 5.5.14 bundles. Keep installed JS unchanged.
'use strict';
function plan(source){
 // A previous KD Hybrid installation may already provide all three hooks.
 if(source.includes('await RKArchives.files(API)') &&
    source.includes('RKArchives.directory(file, open)') &&
    source.includes('RKArchives?.defer(entry)'))return [];
 const edits=[];
 function change(before,after){
  const at=source.indexOf(before);
  if(at<0||source.includes(before,at+before.length))throw Error('Unexpected KD loader: '+before);
  edits.push([at,at+before.length,after]);
 }
 change('let modFiles = await API.getMods();','let modFiles = await RKArchives.files(API);');
 change('return (new zip.ZipReader(new zip.BlobReader(file))).getEntries(options);',`const open = () => (new zip.ZipReader(new zip.BlobReader(file))).getEntries(options);
            if (file instanceof File && !Object.keys(options || {}).length) return RKArchives.directory(file, open);
            return open();`);
 const find='const entry = entries.find((ent) => ent.filename == file);';
 change(find,find+String.raw`
            const deferred = RKArchives.defer(entry);
            if (deferred) {
                const normalized = file.replaceAll("\\", "/");
                KDModFiles[KinkyDungeonRootDirectory + normalized] = deferred;
                if (/^(Data|DisplacementMaps|Models|ModelsBack|TextureAtlas|Music)\//.test(normalized)) {
                    KDModFiles[normalized] = deferred;
                    KDModFiles[PIXI.utils.path.toAbsolute(normalized)] = deferred;
                }
                return;
            }`);
 return edits;
}
module.exports=function patch(source){
 for(const [at,end,text] of plan(source).sort((a,b)=>b[0]-a[0]))
  source=source.slice(0,at)+text+source.slice(end);
 return source;
};
module.exports.plan=plan;

// Same registration order on stock Pixi and native. KD still selects and
// evaluates scripts, handles consent and applies its own Mod Compat setting.
module.exports.compatPlan=function(source){
 const start='let processMod = async (mod) => {';
 const order='await mod.fileorder.reduce(';
 const images=String.raw`KDModFiles[(KinkyDungeonRootDirectory + file).replace("\\", "/")] = `;
 const edits=[];
 for(const [before,after] of [
  [start,'globalThis.RKModCompat?.install();\n    '+start],
  [order,'await (globalThis.RKModCompat?.order(mod.fileorder) ?? mod.fileorder).reduce('],
  [images,String.raw`file = file.replaceAll("\\", "/");
                ${images}`]
 ]){
  const at=source.indexOf(before);
  if(at<0||source.includes(before,at+before.length))return [];
  edits.push([at,at+before.length,after]);
 }
 return edits;
};
