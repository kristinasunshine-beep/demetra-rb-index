import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const draft=require('../../assets/nabavka-draft.js');
const quote=require('../../assets/moja-ponuda-core.js');
const Zip=require('../../assets/vendor/jszip-3.10.1.min.js');
const id='RFQ-20261229-012345AB',email='partner+test@example.com';
function decode(part){
 const [headers,data]=part.split('\r\n\r\n');
 assert.match(headers,/Content-Transfer-Encoding: base64/);
 assert(data.trimEnd().split('\r\n').every(line=>line.length<=76));
 return Buffer.from(data,'base64');
}

test('local unsent MIME draft has one recipient and exactly the exported Excel attachment',async()=>{
 const template=fs.readFileSync(new URL('../../assets/moja-ponuda-template.xlsx',import.meta.url));
 const item=quote.normalizeItem({plantId:'test-plant',offerId:'test-offer',latinName:'Tilia cordata',quantity:'2',parameters:[['Visina sadnice','250–300 cm']]});
 const exported=Buffer.from(await quote.buildRfqXlsx(template,[item],id,Zip));
 // Also check views into larger buffers, to avoid disclosing adjacent bytes.
 const view=Buffer.concat([Buffer.from('private'),exported,Buffer.from('private')]).subarray(7,-7);
 for(const bytes of [view,Uint8Array.from(exported).buffer]){
  const blob=draft.build({id,email,bytes});
  assert.equal(blob.type,'message/rfc822');
  const mime=await blob.text();
  assert.doesNotMatch(mime.replaceAll('\r\n',''),/[\r\n]/);
  const boundary=mime.match(/multipart\/mixed; boundary="([^"]+)"/)[1];
  const [header,body,attachment,end]=mime.split('--'+boundary);
  assert.equal(end,'--\r\n');
  assert.match(header,/^X-Unsent: 1\r\n/);
  assert.deepEqual(header.match(/^To: .+$/gm),['To: '+email]);
  assert.doesNotMatch(header,/^(?:From|Sender|Cc|Bcc):/im);
  assert(header.includes('Subject: Request for Quotation | DEMETRA RB | '+id+'\r\n'));
  assert.match(body,/Content-Type: text\/plain; charset=UTF-8/);
  assert.equal(decode(body).toString('utf8'),draft.message({id,email}).body.replace(/\n/g,'\r\n'));
  assert(attachment.includes('Content-Disposition: attachment; filename="'+id+'.xlsx"'));
  assert.deepEqual(decode(attachment),exported);
 }
});

test('reject malformed, multiple and injected headers and missing workbooks',()=>{
 const bytes=new Uint8Array([0,1,2]);
 for(const bad of [null,['test@example.com'],'',email+'\r\nBcc: x@example.com',email+'\n',email+'%0a',email+',x@example.com',email+';x@example.com','Alice <'+email+'>','x@@example.com','a..b@example.com','x@-test.org','a'.repeat(65)+'@example.com']){
  assert.throws(()=>draft.build({id,email:bad,bytes}),/adresu/);
 }
 for(const bad of [null,[id],id+'\r\nBcc: x@example.com',id+'";',id+'/file','RFQ-','RFQ-'+'x'.repeat(81)]){
  assert.throws(()=>draft.build({id:bad,email,bytes}),/oznaka/);
 }
 for(const bad of [null,'xlsx',new Uint8Array(0),new Uint16Array([1])]){
  assert.throws(()=>draft.build({id,email,bytes:bad}),/Excel/);
 }
});
