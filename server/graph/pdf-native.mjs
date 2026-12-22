// Optional free workstation PDF text layer extraction. No remote PDF/OCR service.
// Does not infer prices from ambiguous columns; browser PDF.js/OCR is the fallback.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createRequire} from 'node:module';
import {extractLorbergBristol,previewLorbergRevision} from '../../assets/nabavka-revision.mjs';
import {layoutRows} from '../../assets/pdf-import.mjs';
const Core=createRequire(import.meta.url)('../../assets/nabavka-import-core.js');
const run=promisify(execFile);
const fallback=reason=>({mode:'pdf-operator-review',rows:[],warnings:[reason]});
export async function previewNativePdf(filename,meta,catalog){
 let stdout;
 try{({stdout}=await run('pdftotext',['-layout','-enc','UTF-8',filename,'-'],{timeout:20000,maxBuffer:6*1024*1024,windowsHide:true}));}
 catch{return fallback('Serverski tekstualni PDF nije dostupan; nastavi pregled/PDF OCR direktno u INDEX-u.');}
 const text=stdout.trim();
 if(text.length<35)return fallback('PDF nema dovoljno čitljivog tekstualnog sadržaja; potreban je OCR u INDEX-u.');
 const rawPages=stdout.split('\f');if(!rawPages.at(-1).trim())rawPages.pop();
 if(rawPages.length>100)return fallback('PDF ima više od 100 strana; podeli dokument pre obrade.');
 const plainPages=rawPages.map((p,i)=>({page:i+1,ocr:false,rows:p.split(/\r?\n/).filter(l=>l.trim()).map(l=>[l.trim()])}));
 if(meta.nurseryId==='lorberg'){
  const dates=[...new Set([...text.matchAll(/\bdate\s+(\d{2})\.(\d{2})\.(\d{4})\b/gi)].map(m=>m[3]+'-'+m[2]+'-'+m[1]))];
  if(dates.length===1)try{
   const revision=extractLorbergBristol(plainPages,dates[0]);
   if(revision){
    const decisions=previewLorbergRevision(revision,catalog,meta.sha256),counts={};
    for(const d of decisions)counts[d.classification]=(counts[d.classification]||0)+1;
    return {mode:'pdf-revision',rows:[],revision:{quoteNumber:revision.quoteNumber,date:revision.date,counts},warnings:['Lorberg revizija: '+Object.entries(counts).map(([k,n])=>k+': '+n).join(', ')+'. Za stručni prikaz otvori lokalni uvoz; revizija ne upisuje automatski cene.']};
   }
  }catch{return fallback('Lorberg identitet ili raspored nije jednoznačan; proveri original u INDEX-u.');}
 }
 let columns=null,lastHeader=null;const rows=[],warnings=[];
 for(const [p,textPage] of rawPages.entries()){
  // Poppler preserves visual alignment. Rebuild column spans from actual character positions.
  const items=[];
  for(const [i,line] of textPage.split(/\r?\n/).entries())for(const match of line.matchAll(/\S(?:.*?\S)?(?= {2,}|$)/g))items.push({str:match[0],x:match.index*12,y:-(i+1)*12,width:match[0].length*12});
  const parsed=layoutRows(items,columns);columns=parsed.columns;
  let source=parsed.rows,offset=0,result;
  try{result=Core.generic(source);lastHeader=source.find(r=>r.some(v=>/^(?:unit price(?: \(eur\)| eur)?|price eur|cena \(eur\)|cena eur|jedinična cena)$/i.test(String(v).trim())))||lastHeader;}
  catch(e){if(!lastHeader){warnings.push('Strana '+(p+1)+': '+e.message);continue;}source=[lastHeader,...source];offset=-1;try{result=Core.generic(source);}catch{warnings.push('Strana '+(p+1)+': nečitljiv raspored.');continue;}}
  rows.push(...result.map(r=>({...r,row:r.row+offset,sheet:'PDF strana '+(p+1),sheetIndex:p,page:p+1,ocr:false})));
 }
 if(rows.length>10000||!rows.some(r=>r.eligible))return fallback('Nema jednoznačnih cenovnih redova u tekstualnom PDF-u. Nastavi PDF/OCR pregled u INDEX-u.');
 return {mode:'pdf-native',rows,warnings};
}
