// SPDX-License-Identifier: MPL-2.0
// Only called for the two checked KD 5.5.14 bundles. Keep installed JS unchanged.
'use strict';
module.exports=function patch(source){
 function change(before,after){
  if(source.split(before).length!==2)throw Error('Unexpected KD loader: '+before);
  source=source.replace(before,()=>after);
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
 return source;
};
