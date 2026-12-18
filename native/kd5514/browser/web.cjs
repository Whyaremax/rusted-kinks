// SPDX-License-Identifier: MIT
// Local browser launcher. Read a user's own KD installation, never the desktop
// profile or Mods directory. No dependencies, no connections to remote hosts.
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {pipeline}=require('node:stream'),{createHash}=require('node:crypto');
const hashes=new Set([
 'cae7b1072ad36ea9fa107ab63cd43fe0ea05fa89b65133e978e733e637713076',
 '2142f55f0d58cbeb9136a061cdb76e7b856a7eb6716d10643b9ab97061267bab',
 '9278bc3df9bce14dd8a7d23d1f57875a55f2455377409b88df84bdf6660291cc'
]);
const mime={'.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.txt':'text/plain',
 '.csv':'text/csv','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg',
 '.gif':'image/gif','.webp':'image/webp','.svg':'image/svg+xml','.ttf':'font/ttf','.otf':'font/otf',
 '.woff':'font/woff','.woff2':'font/woff2','.ogg':'audio/ogg','.mp3':'audio/mpeg','.wav':'audio/wav',
 '.m4a':'audio/mp4','.bank':'application/octet-stream','.pack':'application/octet-stream','.zip':'application/zip'};
const dirs=new Set(['Game','TextureAtlas','Backgrounds','DisplacementMaps','Fonts','Music','Scripts','Screens']);
const assets=new Set(['style.css','Logo.png','Icon.png']);
function startFiles(base,kit){
 const file=path.join(base,'out','main.js');
 const bytes=fs.readFileSync(file);
 if(!hashes.has(createHash('sha256').update(bytes).digest('hex')))
  throw Error('Unknown out/main.js. Use a supported Kinky Dungeon 5.5.14 installation.');
 // Local HTTP can use KD's on-demand textures. Preserve the player's Preload
 // toggle, resolution and other preferences. Never rewrite any installed file.
 // Fast frames can precede the CSV on reload. With ModCompat off, KD would
 // parse "[NotFound] KDVersionStr" as NaN and never check the version again.
 const source=bytes.toString('utf8')
  .replace(/(function KDUpdateForcePreload\(\) \{\s*)if \(\(!KDGetAPI\(\) && !TestMode\)\)/,'$1if (false)')
  .replace('if (VersionMajor < 0) {','if (VersionMajor < 0 && HasText("KDVersionStr")) {');
 // Keep the game's own page, canvas and libraries. Drop desktop injections.
 const main='<script src="./out/main.js"></script>';
 const html=fs.readFileSync(path.join(base,'index.html'),'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,s=>
   s===main||/^<script src="(?:Game\/pixi\.min\.js|Scripts\/lib\/[^"]+\.js)"><\/script>$/.test(s)?s:'')
  .replace('Game/Locks/Red.png','Icon.png');
 if(html.split(main).length!==2||!html.includes('Game/pixi.min.js'))throw Error('Unsupported game index.html');
 const index=html.replace(main,'<script src="/regions.js"></script>'+main+
  '<script src="/browser.js" data-rk-local="5.5.14"></script>');
 return new Map([['index.html',index],['out/main.js',source],
  ...['regions.js','browser.js'].map(name=>[name,fs.readFileSync(path.join(kit,name))])]);
}
function webServer(game,kit=__dirname){
 const base=fs.realpathSync(path.join(game,'resources','app'));
 const code=startFiles(base,kit);
 return http.createServer(async(req,res)=>{
  const fail=status=>{res.writeHead(status);res.end()};
  const host='127.0.0.1:'+req.socket.localPort;
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host)return fail(403);
  if(!['GET','HEAD'].includes(req.method))return fail(405);
  res.setHeader('Content-Security-Policy',"frame-ancestors 'none'");
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  try{
   const name=decodeURIComponent(req.url.split('?')[0].slice(1))||'index.html';
   if(code.has(name)){
    res.setHeader('Content-Type',(name==='index.html'?'text/html':'text/javascript')+'; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    return res.end(code.get(name));
   }
   const parts=name.split('/'),type=mime[path.extname(name).toLowerCase()];
   if(!type||parts.some(p=>!p||p.startsWith('.')||/[\\:\0]/.test(p)||/[. ]$/.test(p)))return fail(404);
   const top=assets.has(name);
   if(!top&&!dirs.has(parts[0]))return fail(404);
   const file=await fs.promises.realpath(path.join(base,name));
   if(top?file!==path.join(base,name):!file.startsWith(base+path.sep+parts[0]+path.sep))return fail(404);
   const stat=await fs.promises.stat(file);
   if(!stat.isFile())return fail(404);
   res.setHeader('Content-Type',type);
   res.setHeader('Cache-Control','private, max-age=300');
   res.setHeader('Content-Length',stat.size);
   if(req.method==='HEAD')return res.end();
   pipeline(fs.createReadStream(file),res,()=>{});
  }catch{fail(404)}
 });
}
module.exports={webServer};
if(require.main===module){
 try{
  const port=Number(process.argv[3]||7791);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid port');
  const server=webServer(process.argv[2]||process.cwd());
  server.on('error',e=>{console.error(e.message);process.exitCode=1});
  server.listen(port,'127.0.0.1',()=>console.log('Open http://127.0.0.1:'+port+'/ in your browser. Press Ctrl+C to stop.'));
 }catch(e){console.error('Run node web.cjs "path to Kinky Dungeon".',e.message);process.exitCode=1}
}
