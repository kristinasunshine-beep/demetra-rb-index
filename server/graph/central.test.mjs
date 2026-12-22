import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createCentral} from './central.mjs';
const plant={id:'p1',latinName:'Acer campestre'},offer={id:'o1',plantId:'p1'},nursery={id:'n1'};
const item={offerId:'o1',plantId:'p1',latinName:'Acer campestre',parameters:[['Visina sadnice','300 cm']],quantity:'2'};
const email='test@example.com';
const req={items:[item],recipients:[{nurseryId:'n1',email}]};
const config=dir=>({centralDir:dir,live:true,centralSend:true,recipients:[email],pollSeconds:0});
const url=p=>new URL('http://localhost'+p);
const deps=graph=>({graph,getCatalog:()=>({plants:[plant],offers:[offer],nurseries:[nursery]}),buildWorkbook:async()=>Buffer.from('mock workbook')});
test('durable explicit approval, individual send and no repeated send',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'demetra-central-'));
 try{
  const calls=[];const d=deps(async(p,o)=>{calls.push({p,o});return {accepted:true};});
  let app=createCentral(config(dir),d);
  const r=await app.handle('POST',url('/api/central/requests'),req);
  await assert.rejects(app.handle('POST',url('/api/central/requests/'+r.id+'/send'),{approve:false,recipientEmails:[email]}));
  await assert.rejects(app.handle('POST',url('/api/central/requests/'+r.id+'/send'),{approve:true,recipientEmails:['other@example.com']}));
  assert.equal(calls.length,0);
  await app.handle('POST',url('/api/central/requests/'+r.id+'/send'),{approve:true,recipientEmails:[email]});
  app=createCentral(config(dir),d);
  const result=await app.handle('POST',url('/api/central/requests/'+r.id+'/send'),{approve:true,recipientEmails:[email]});
  assert.equal(result.recipients[0].status,'accepted');assert.equal(calls.length,1);
  assert.deepEqual(calls[0].o.body.message.toRecipients,[{emailAddress:{address:email}}]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('ambiguous send is never automatically repeated; sending disabled by default',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'demetra-central-'));
 try{
  let calls=0;const d=deps(async()=>{calls++;throw Error('network');});
  let app=createCentral({...config(dir),centralSend:false},d);
  const r=await app.handle('POST',url('/api/central/requests'),req);
  const p=url('/api/central/requests/'+r.id+'/send'),approval={approve:true,recipientEmails:[email]};
  await assert.rejects(app.handle('POST',p,approval));assert.equal(calls,0);
  app=createCentral(config(dir),d);await app.handle('POST',p,approval);
  app=createCentral(config(dir),d);const out=await app.handle('POST',p,approval);
  assert.equal(out.recipients[0].status,'uncertain');assert.equal(calls,1);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('standalone supplier document is parsed, partial selection is durable, replay and unrelated RFQ are rejected',async()=>{
 const {createRequire}=await import('node:module');
 const X=createRequire(import.meta.url)('../../assets/vendor/xlsx-0.20.3.full.min.js');
 const book=X.utils.book_new();
 X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['Botanical name','Specifications','Unit','Unit price (EUR)'],['Acer campestre','Height: 300 cm','pcs',40],['Tilia cordata','Height: 100 cm','pcs',25]]),'Offer');
 const contentBytes=Buffer.from(X.write(book,{type:'buffer',bookType:'xlsx'})).toString('base64');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'demetra-central-'));
 const paths=[];
 const graph=async p=>{
  paths.push(p);
  if(p.startsWith('/mailFolders/'))return {value:[{id:'a',subject:'Standalone quotation',from:{emailAddress:{address:email}},hasAttachments:true},{id:'b',subject:'RFQ-other',from:{emailAddress:{address:email}},hasAttachments:true},{id:'c',subject:'Standalone quotation',from:{emailAddress:{address:'unverified@example.invalid'}},hasAttachments:true}]};
  if(p==='/messages/a/attachments?$select=id,name,contentType,size,isInline')return {value:[{id:'file',name:'offer.xlsx',size:100,isInline:false}]};
  if(p==='/messages/a/attachments/file')return {'@odata.type':'#microsoft.graph.fileAttachment',name:'offer.xlsx',contentBytes};
  throw Error('Unrecognized call');
 };
 const dependencies={...deps(graph),getCatalog:()=>({plants:[plant],offers:[offer],nurseries:[{...nursery,contact:email,contactVerification:{status:'verified_public_source'}}]})};
 try{
  let app=createCentral(config(dir),dependencies);
  assert.equal((await app.handle('POST',url('/api/central/poll'),{})).added,1);
  let [a]=(await app.handle('GET',url('/api/central/inbox'))).attachments;
  assert.equal(a.requestId,'');assert.equal(a.preview.mode,'generic-excel');assert.equal(a.preview.rows.length,2);
  assert(!paths.some(p=>p.includes('/messages/b')||p.includes('/messages/c')));
  const confirm=url('/api/central/attachments/'+a.id+'/confirm');
  assert.equal((await app.handle('POST',confirm,{approve:true,date:'2026-12-16',rows:['0:2']})).status,'partial-private-catalog');
  app=createCentral(config(dir),dependencies);
  [a]=(await app.handle('GET',url('/api/central/inbox'))).attachments;
  assert.equal(a.status,'partially-confirmed');assert.deepEqual(a.confirmedRows,['0:2']);
  await assert.rejects(app.handle('POST',confirm,{approve:true,date:'2026-12-17',rows:['0:3']}));
  assert.equal((await app.handle('POST',confirm,{approve:true,date:'2026-12-16',rows:['0:3']})).status,'confirmed-private-catalog');
  assert.equal((await app.handle('POST',url('/api/central/poll'),{})).added,0);
  const {batch}=await app.handle('GET',url('/api/central/catalog'));
  assert.equal(batch.offers.length,2);assert.equal(batch.plants.length,1);
  assert.deepEqual(batch.offers.map(x=>x.price),[40,25]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('verified sender: automatic Excel ingestion, isolated exceptions and no duplicate writes',async()=>{
 const {createRequire}=await import('node:module');
 const X=createRequire(import.meta.url)('../../assets/vendor/xlsx-0.20.3.full.min.js');
 const book=X.utils.book_new();
 X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['Date','16.12.2026'],['Botanical name','Specifications','Unit','Unit price (EUR)','Currency'],['Acer campestre','Height: 300 cm','pcs',40,'EUR'],['Tilia cordata','Height: 100 cm','pcs',25,'EUR'],['Acer rubrum','Height: 300 cm','pcs',50,'CHF']]),'Offer');
 const contentBytes=Buffer.from(X.write(book,{type:'buffer',bookType:'xlsx'})).toString('base64');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'demetra-auto-'));
 const graph=async p=>{
  if(p.startsWith('/mailFolders/'))return {value:[{id:'a',subject:'Standalone quotation',from:{emailAddress:{address:email}},hasAttachments:true,receivedDateTime:'2026-12-17T10:00:00Z'}]};
  if(p.startsWith('/messages/a/attachments?'))return {value:[{id:'file',name:'offer.xlsx',size:100,isInline:false}]};
  if(p.endsWith('/attachments/file'))return {'@odata.type':'#microsoft.graph.fileAttachment',name:'offer.xlsx',contentBytes};
  throw Error('unexpected call');
 };
 const dependencies={...deps(graph),getCatalog:()=>({plants:[plant],offers:[offer],nurseries:[{...nursery,contact:email,contactVerification:{status:'verified_public_source'}}]})};
 try{
  let app=createCentral(config(dir),dependencies);
  assert.equal((await app.handle('POST',url('/api/central/poll'),{})).added,1);
  let [a]=(await app.handle('GET',url('/api/central/inbox'))).attachments;
  assert.equal(a.status,'partially-confirmed');assert.equal(a.automaticSummary.recorded,2);
  assert.deepEqual(a.preview.rows.map(x=>x.processingStatus),['recorded-private','recorded-private','exception']);
  assert.equal(a.preview.rows[0].existingPlantId,'p1');assert(a.preview.rows[1].existingPlantId);
  assert.equal(a.preview.rows[2].existingPlantId,undefined);
  let {batch}=await app.handle('GET',url('/api/central/catalog'));
  assert.equal(batch.offers.length,2);assert.equal(batch.plants.length,1);
  assert(batch.offers.every(o=>o.sourceEvidence.processing==='automatic'&&o.sourceEvidence.dateOrigin==='printed_document'&&o.sourceDate==='2026-12-16'));
  app=createCentral(config(dir),dependencies);
  assert.equal((await app.handle('POST',url('/api/central/poll'),{})).added,0);
  assert.equal((await app.handle('GET',url('/api/central/catalog'))).batch.offers.length,2);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

// Tiny valid text PDF built entirely from synthetic test data.
function fixturePdf(lines){
 const escape=s=>s.replace(/[()\\]/g,'\\$&');
 let stream='BT /F1 10 Tf 40 790 Td 15 TL '+lines.map((s,i)=>(i?'T* ':'')+'('+escape(s)+') Tj').join(' ')+' ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'\nendstream'];
 let s='%PDF-1.4\n',offsets=[0];objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(s));s+=(i+1)+' 0 obj\n'+o+'\nendobj\n';});const x=Buffer.byteLength(s);s+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+x+'\n%%EOF\n';return Buffer.from(s).toString('base64');
}
test('first and later same quote: automatic private cards, revision archive, separate alternatives and ambiguity',async()=>{
 const {spawnSync}=await import('node:child_process');
 assert.equal(spawnSync('pdftotext',['-v']).status,0,'Poppler required for central PDF acceptance test');
 const pdf=(date,rows)=>fixturePdf(['Lorberg Quality Plants','Quotation no. 999999','date '+date,'Bristol Park // ex nursery','pos. quant. unit    description / quality    UP / EUR   TP / EUR',...rows]);
 const docs=[pdf('16.12.2026',['10 2 Stk. Acer campestre 45,00 90,00','Sol Baum 20-25','11 3 Stk. Quercus testensis 80,00 240,00','Sol Baum 20-25']),pdf('17.12.2026',['10 2 Stk. Acer campestre 45,00 90,00','Sol Baum 20-25','10.1 2 Stk. - Alternativposition - 58,00 (116,00)','Acer campestre','Sol Baum 25-30','999.1 3 Stk. - Alternativposition - 80,00 (240,00)','Tilia cordata','Sol Baum 20-25']),pdf('18.12.2026',['10 2 Stk. Acer campestre 46,00 92,00','Sol Baum 20-25','10.1 2 Stk. - Alternativposition - 58,00 (116,00)','Acer campestre','Sol Baum 25-30'])];
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'demetra-auto-pdf-'));let visible=1;
 const graph=async p=>{
  if(p.startsWith('/mailFolders/'))return {value:docs.slice(0,visible).map((_,i)=>({id:'m'+i,subject:'Independent quote',from:{emailAddress:{address:email}},hasAttachments:true,receivedDateTime:'2026-12-'+(16+i)+'T10:00:00Z'})).reverse()};
  const m=p.match(/messages\/m(\d+)\/attachments/);assert(m);if(p.includes('?'))return {value:[{id:'file',name:'offer.pdf',size:100,isInline:false}]};
  return {'@odata.type':'#microsoft.graph.fileAttachment',name:'offer.pdf',contentBytes:docs[Number(m[1])]};
 };
 const dep={...deps(graph),getCatalog:()=>({plants:[plant],offers:[],nurseries:[{id:'lorberg',contact:email,contactVerification:{status:'verified_public_source'}}]})};
 try{
  const app=createCentral(config(dir),dep);
  for(let i=0;i<3;i++){visible=i+1;assert.equal((await app.handle('POST',url('/api/central/poll'),{})).added,1);}
  const {attachments}=await app.handle('GET',url('/api/central/inbox'));
  assert.deepEqual(attachments[0].preview.revision.counts,{'new-exact':2});
  assert.deepEqual(attachments[1].preview.revision.counts,{unchanged:1,'new-alternative':1,review:1,absent:1});
  assert.deepEqual(attachments[2].preview.revision.counts,{revised:1,unchanged:1,absent:1});
  assert.equal(attachments[1].preview.rows.find(r=>r.classification==='review').processingStatus,'exception');
  const {batch}=await app.handle('GET',url('/api/central/catalog'));
  assert.equal(batch.offers.length,4);assert.equal(batch.plants.length,1);
  const alternative=batch.offers.find(o=>o.sourceEvidence.alternativeFor);assert(alternative);assert.equal(alternative.sourceEvidence.alternativeFor,'10');assert.equal(alternative.plantId,'p1');
  assert.equal((await app.handle('POST',url('/api/central/poll'),{})).added,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('scanned PDF: local OCR reads rows and date without re-uploading',async()=>{
 const {previewNativePdf}=await import('./pdf-native.mjs');
 const fixture=new URL('../../scripts/tests/fixtures/automatic-scanned-offer.pdf',import.meta.url);
 const {fileURLToPath}=await import('node:url');
 const r=await previewNativePdf(fileURLToPath(fixture),{nurseryId:'n1',receivedAt:'2026-12-17T10:00:00Z'},{});
 assert.equal(r.mode,'pdf-native');
 assert.deepEqual(r.rows.map(v=>[v.name,v.price,v.ocr,v.eligible]),[['Acer campestre',45,true,true],['Tilia cordata',25,true,true]]);
 assert.deepEqual(r.dateInfo,{date:'2026-12-16',dateOrigin:'printed_document'});
});
