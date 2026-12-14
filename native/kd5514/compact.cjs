// SPDX-License-Identifier: MIT
// Build-time only. Never parse or rewrite game or mod sources here.
'use strict';
const esbuild=require('esbuild'),fs=require('node:fs');
const files=JSON.parse(fs.readFileSync(0,'utf8'));
for(const [name,source] of Object.entries(files)){
 const notice=source.match(/^\/\/ SPDX-License-Identifier: [^\r\n]+/)?.[0];
 if(!notice)throw Error('Missing license in '+name);
 const result=esbuild.transformSync(source,{target:'es2022',charset:'utf8',
  legalComments:'inline',minifyWhitespace:true,minifyIdentifiers:false,minifySyntax:false});
 files[name]=notice+'\n'+result.code;
}
process.stdout.write(JSON.stringify(files));
