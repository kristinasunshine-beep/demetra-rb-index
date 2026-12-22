// Optional, read-only same-origin INDEX shell for a workstation. No remote hosting.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const allowedRoots=new Set(['assets','data','fonts']);
const allowedFiles=new Set(['index.html','manifest.webmanifest','service-worker.js']);
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.woff':'font/woff','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm','.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','.gz':'application/gzip'};
export function localOrigin(req){
 const host=req.headers.host||'',port=req.socket.localPort;
 return [`127.0.0.1:${port}`,`localhost:${port}`].includes(host)?'http://'+host:null;
}
export function serveLocal(req,res,url){
 if(!['GET','HEAD'].includes(req.method))return false;
 let name;try{name=decodeURIComponent(url.pathname).replace(/^\//,'')||'index.html';}catch{return false;}
 const segments=name.split('/');
 if(segments.some(x=>!x||x.startsWith('.')||x.includes('\\'))||!(allowedFiles.has(name)||allowedRoots.has(segments[0])))return false;
 const type=types[path.extname(name).toLowerCase()]||'application/octet-stream';
 let filename;try{
  filename=fs.realpathSync(path.join(root,name));
  if(!filename.startsWith(root+path.sep)||!fs.statSync(filename).isFile())return false;
  if(segments.length>1&&!filename.startsWith(path.join(root,segments[0])+path.sep))return false;
 }catch{return false;}
 const headers={'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Length':fs.statSync(filename).size};
 res.writeHead(200,headers);
 if(req.method==='HEAD'){res.end();return true;}
 const stream=fs.createReadStream(filename);stream.on('error',()=>res.destroy());stream.pipe(res);return true;
}
