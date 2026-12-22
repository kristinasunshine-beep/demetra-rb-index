// Optional free workstation PDF text layer extraction. No remote PDF/OCR service.
// Does not infer prices from ambiguous columns; browser PDF.js/OCR is the fallback.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {documentDate} from './date-evidence.mjs';
import {createRequire} from 'node:module';
import {extractLorbergBristol,previewLorbergRevision} from '../../assets/nabavka-revision.mjs';
import {layoutRows} from '../../assets/pdf-import.mjs';
const Core=createRequire(import.meta.url)('../../assets/nabavka-import-core.js');
const run=promisify(execFile);
const fallback=reason=>({mode:'pdf-operator-review',rows:[],warnings:[reason]});
async function ocrPages(filename){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'demetra-pdf-ocr-'));
 try{
  const {stdout:info}=await run('pdfinfo',[filename],{timeout:15000,windowsHide:true});
  const count=Number(info.match(/^Pages:\s+(\d+)$/m)?.[1]);if(!Number.isInteger(count)||count<1||count>20)throw Error('OCR page limit');
  const prefix=path.join(dir,'page');
  await run('pdftoppm',['-r','200','-png',filename,prefix],{timeout:120000,maxBuffer:1024*1024,windowsHide:true});
  const names=(await fs.readdir(dir)).filter(n=>n.endsWith('.png')).sort((a,b)=>Number(a.match(/(\d+)\.png$/)[1])-Number(b.match(/(\d+)\.png$/)[1]));
  const pages=[];
  for(const name of names){
   const {stdout}=await run('tesseract',[path.join(dir,name),'stdout','--psm','6','tsv'],{timeout:60000,maxBuffer:6*1024*1024,windowsHide:true});
   const words=stdout.split(/\r?\n/).slice(1).map(l=>l.split('\t')).filter(v=>v[0]==='5'&&v[11]?.trim());
   if(!words.length||words.some(v=>Number(v[10])<85))throw Error('OCR confidence insufficient');
   pages.push(words.map(v=>({str:v[11],x:Number(v[6])/2.78,y:-(Number(v[7])+Number(v[9])/2)/2.78,width:Number(v[8])/2.78,height:Number(v[9])/2.78})));
  }
  if(pages.length!==count)throw Error('OCR incomplete');return pages;
 }finally{await fs.rm(dir,{recursive:true,force:true});}
}
export async function previewNativePdf(filename,meta,catalog){
 let stdout='',scanned=null;
 try{({stdout}=await run('pdftotext',['-layout','-enc','UTF-8',filename,'-'],{timeout:20000,maxBuffer:6*1024*1024,windowsHide:true}));}
 catch{}
 if(stdout.trim().length<35)try{scanned=await ocrPages(filename);}catch{return fallback('PDF/OCR nije dao pouzdan rezultat. Original je sačuvan; izuzetak za proveru.');}
 const nativePages=stdout.split('\f').filter((p,i,a)=>i<a.length-1||p.trim());
 let mixedScans=null,ocrWarning='';
 if(!scanned&&nativePages.some(p=>p.trim().length<35))try{mixedScans=await ocrPages(filename);}catch{ocrWarning='Jedna ili više strana nije čitljiva ni OCR-om; potrebna je provera tih strana.';}
 const text=scanned?scanned.flat().map(x=>x.str).join(' '):stdout.trim();
 const rawPages=scanned?scanned.map(()=> ''):stdout.split('\f');if(!scanned&&!rawPages.at(-1).trim())rawPages.pop();
 if(rawPages.length>100)return fallback('PDF ima više od 100 strana; podeli dokument pre obrade.');
 const plainPages=rawPages.map((p,i)=>({page:i+1,ocr:false,rows:p.split(/\r?\n/).filter(l=>l.trim()).map(l=>[l.trim()])}));
 if(meta.nurseryId==='lorberg'&&!scanned&&!mixedScans&&!ocrWarning){
  const dates=[...new Set([...text.matchAll(/\bdate\s+(\d{2})\.(\d{2})\.(\d{4})\b/gi)].map(m=>m[3]+'-'+m[2]+'-'+m[1]))];
  if(dates.length===1)try{
   const revision=extractLorbergBristol(plainPages,dates[0]);
   if(revision){
    const decisions=previewLorbergRevision(revision,catalog,meta.sha256),counts={};
    for(const d of decisions)counts[d.classification]=(counts[d.classification]||0)+1;
    return {mode:'pdf-revision',dateInfo:{date:revision.date,dateOrigin:'printed_document'},rows:decisions.map((d,i)=>{
     const v=d.incoming||d.previous,eligible=['new-exact','new-alternative','revised'].includes(d.classification);
     return {row:i+1,sheetIndex:0,sheet:'Lorberg pozicija '+d.position,page:d.incoming?.page,name:v?.name||'',spec:'Originalna specifikacija: '+(v?.spec||'') ,rawSpecification:v?.spec,price:v?.price,plantId:d.existingPlantId||'',classification:d.classification,reason:d.reason,eligible,quotePosition:d.position,quoteIdentity:{number:revision.quoteNumber,project:revision.projectKey},quantity:v?.quantity,...(v?.alternativeFor?{alternativeFor:v.alternativeFor}:{}),existingPlantId:d.existingPlantId,previousPrice:d.previous?.price??null};
    }),revision:{quote:revision,quoteNumber:revision.quoteNumber,date:revision.date,counts,firstOffer:decisions[0]?.firstOffer===true},warnings:[]};
   }
  }catch{return fallback('Lorberg identitet ili raspored nije jednoznačan; original je sačuvan kao izuzetak.');}
 }
 const dateInfo=documentDate(text,meta.receivedAt);let columns=null,lastHeader=null;const rows=[],warnings=ocrWarning?[ocrWarning]:[];
 for(const [p,textPage] of rawPages.entries()){
  // Poppler preserves visual alignment. Rebuild column spans from actual character positions.
  const ocrItems=scanned?.[p]||(textPage.trim().length<35?mixedScans?.[p]:null);const items=ocrItems||[];
  if(!ocrItems)for(const [i,line] of textPage.split(/\r?\n/).entries())for(const match of line.matchAll(/\S(?:.*?\S)?(?= {2,}|$)/g))items.push({str:match[0],x:match.index*12,y:-(i+1)*12,width:match[0].length*12});
  const parsed=layoutRows(items,columns);columns=parsed.columns;
  let source=parsed.rows,offset=0,result;
  try{result=Core.generic(source);lastHeader=source.find(r=>r.some(v=>/^(?:unit price(?: \(eur\)| eur)?|price eur|cena \(eur\)|cena eur|jedinična cena)$/i.test(String(v).trim())))||lastHeader;}
  catch(e){if(!lastHeader){warnings.push('Strana '+(p+1)+': '+e.message);continue;}source=[lastHeader,...source];offset=-1;try{result=Core.generic(source);}catch{warnings.push('Strana '+(p+1)+': nečitljiv raspored.');continue;}}
  rows.push(...result.map(r=>({...r,row:r.row+offset,sheet:'PDF strana '+(p+1),sheetIndex:p,page:p+1,ocr:!!ocrItems})));
 }
 if(rows.length>10000||!rows.some(r=>r.eligible))return fallback('PDF/OCR nema jednoznačne cenovne redove. Original je sačuvan kao izuzetak.');
 return {mode:'pdf-native',rows,warnings,dateInfo};
}
