// Same pinned PDF/OCR runtime used by GitHub Pages, installed locally on demand.
// No service subscriptions, credentials, original documents or catalog edits.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),target=path.join(root,'assets/vendor/pdf-runtime');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'demetra-pdf-runtime-'));
const packages=['pdfjs-dist@4.10.38','tesseract.js@6.0.1','tesseract.js-core@6.0.0','@tesseract.js-data/eng@1.0.0','@tesseract.js-data/srp_latn@1.0.0'];
const mkdir=p=>fs.mkdirSync(p,{recursive:true});
const copy=(a,b)=>{mkdir(path.dirname(b));fs.cpSync(a,b,{recursive:true});};
const find=(dir,name)=>{for(const f of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,f.name);if(f.isDirectory()){const match=find(p,name);if(match)return match;}else if(f.name===name)return p;}return null;};
try{
 const result=spawnSync('npm',['install','--no-save','--no-package-lock','--ignore-scripts',...packages],{cwd:temp,shell:process.platform==='win32',stdio:'inherit'});
 if(result.status!==0)throw Error('NPM installation failed; no runtime installed.');
 const mods=path.join(temp,'node_modules'),staging=path.join(temp,'runtime');
 for(const n of ['pdf.min.mjs','pdf.worker.min.mjs'])copy(path.join(mods,'pdfjs-dist/build',n),path.join(staging,'pdfjs',n));
 for(const n of ['cmaps','standard_fonts','wasm'])if(fs.existsSync(path.join(mods,'pdfjs-dist',n)))copy(path.join(mods,'pdfjs-dist',n),path.join(staging,n));
 for(const n of ['tesseract.min.js','worker.min.js'])copy(path.join(mods,'tesseract.js/dist',n),path.join(staging,'tesseract',n));
 for(const n of fs.readdirSync(path.join(mods,'tesseract.js-core')).filter(x=>/\.wasm/.test(x)))copy(path.join(mods,'tesseract.js-core',n),path.join(staging,'tesseract-core',n));
 for(const lang of ['eng','srp_latn']){
  const model=find(path.join(mods,'@tesseract.js-data',lang),lang+'.traineddata.gz');if(!model)throw Error('Missing OCR language '+lang);
  copy(model,path.join(staging,'lang',lang+'.traineddata.gz'));
 }
 mkdir(target);fs.cpSync(staging,target,{recursive:true});
 console.log('Lokalni PDF/OCR runtime je spreman.');
}finally{fs.rmSync(temp,{recursive:true,force:true});}
