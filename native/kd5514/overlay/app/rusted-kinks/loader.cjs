// SPDX-License-Identifier: MPL-2.0
// Only called for the two checked KD 5.5.14 bundles. Keep installed JS unchanged.
'use strict';
function plan(source){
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
                KDModFiles[(KinkyDungeonRootDirectory + file).replace("\\", "/")] = deferred;
                const normalized = file.replace("\\", "/");
                if (/^(Data|DisplacementMaps|Models|ModelsBack|TextureAtlas|Music)\//.test(normalized)) {
                    KDModFiles[normalized] = deferred;
                    KDModFiles[PIXI.utils.path.toAbsolute(file).replace("\\", "/")] = deferred;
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
