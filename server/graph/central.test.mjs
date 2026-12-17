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
