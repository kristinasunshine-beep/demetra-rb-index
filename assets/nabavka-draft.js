// Local Outlook draft only. The user chooses the sending account in their mail app.
(function(root){
 'use strict';
 function validRecipient(email){
  if(typeof email!=='string'||email.length>254)return false;
  const [local,domain,...extra]=email.split('@');
  if(!domain||extra.length||local.length>64||!(/^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/i.test(local)))return false;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain);
 }
 function message({id,email}){
  if(typeof id!=='string'||id.length>84||!/^RFQ-[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*$/.test(id))throw Error('Neispravna oznaka zahteva.');
  if(!validRecipient(email))throw Error('Proveri adresu rasadnika. Unesi jednu mejl adresu.');
  return {
   subject:'Request for Quotation | DEMETRA RB | '+id,
   body:'Dear Nursery Partner,\n\nPlease find attached our request for quotation.\n\nKind regards,\nDEMETRA RB\noffice@demetrarb.com\nhttps://demetrarb.com/BG/\n+381 11 3112798'
  };
 }
 // Each full block is an exact multiple of 57 source bytes per 76-character MIME line.
 function base64(bytes){
  const chunks=[],size=57*256;
  for(let i=0;i<bytes.length;i+=size){
   const block=btoa(String.fromCharCode(...bytes.subarray(i,i+size)));
   chunks.push(block.match(/.{1,76}/g).join('\r\n')+'\r\n');
  }
  return chunks;
 }
 function build({id,email,bytes}){
  const {subject,body}=message({id,email});
  const workbook=bytes instanceof ArrayBuffer?new Uint8Array(bytes):bytes;
  if(!(workbook instanceof Uint8Array)||!workbook.byteLength)throw Error('Nedostaje Excel prilog.');
  const boundary='demetra-rfq-'+id.slice(0,48); // Hyphens cannot appear in base64.
  const filename=id+'.xlsx';
  return new Blob([
   'X-Unsent: 1\r\n',
   'To: '+email+'\r\n',
   'Subject: '+subject+'\r\n',
   'MIME-Version: 1.0\r\n',
   'Content-Type: multipart/mixed; boundary="'+boundary+'"\r\n\r\n',
   '--'+boundary+'\r\n',
   'Content-Type: text/plain; charset=UTF-8\r\n',
   'Content-Transfer-Encoding: base64\r\n\r\n',
   ...base64(new TextEncoder().encode(body.replace(/\n/g,'\r\n'))),
   '--'+boundary+'\r\n',
   'Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet; name="'+filename+'"\r\n',
   'Content-Disposition: attachment; filename="'+filename+'"\r\n',
   'Content-Transfer-Encoding: base64\r\n\r\n',
   ...base64(workbook),
   '--'+boundary+'--\r\n'
  ],{type:'message/rfc822'});
 }
 const api={build,message};
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.DemetraRfqDraft=api;
})(globalThis);
