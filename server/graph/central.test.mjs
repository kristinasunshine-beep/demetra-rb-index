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
