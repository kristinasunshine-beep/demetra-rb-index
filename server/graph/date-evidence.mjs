// Do not turn an e-mail's receipt into a claimed issue date.
export function documentDate(text,receivedAt){
 const found=new Set();let invalid=false;
 const today=new Date().toISOString().slice(0,10);
 for(const m of String(text).matchAll(/\b(?:quotation date|offer date|datum ponude|datum|date|angebotsdatum)\s*[:=]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})\b/gi)){
  let d=m[1];if(d.includes('.')){const [day,month,year]=d.split('.');d=year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');}
  if(!valid(d,today))invalid=true;else found.add(d);
 }
 if(invalid||found.size>1)return {date:null,dateOrigin:null,reason:'Datum dokumenta nije jednoznačan ili je nevažeći.'};
 if(found.size===1)return {date:[...found][0],dateOrigin:'printed_document'};
 const date=typeof receivedAt==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(receivedAt)&&Number.isFinite(Date.parse(receivedAt))?receivedAt.slice(0,10):'';
 return valid(date,today)?{date,dateOrigin:'receipt_date'}:{date:null,dateOrigin:null,reason:'Nema pouzdanog datuma dokumenta ili prijema.'};
}
function valid(d,today){return /^\d{4}-\d{2}-\d{2}$/.test(d)&&d>='2025-01-01'&&d<=today&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;}
