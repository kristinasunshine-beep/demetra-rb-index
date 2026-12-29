(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.DemetraRfqImport=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const clean=v=>String(v??'').trim().replace(/\s+/g,' ');
const norm=v=>clean(v).normalize('NFKC').replace(/[‘’“”"']/g,'').replace(/[‐‑‒–—]/g,'-').toLowerCase();
const validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const today=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const idOk=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v);
const botanical=v=>typeof v==='string'&&v.length<=240&&/^[A-Z][a-zA-Z-]+\s+(?:(?:x|×)\s+)?(?:[a-z][a-zA-Z-]+|['‘][^'’]+['’])(?:\s+[^\r\n:;<>]+)?$/.test(v);
function price(v){
 let n;if(typeof v==='number')n=v;
 else if(typeof v==='string'){
  const s=clean(v);let decimal;
  if(/^[1-9]\d{0,2}(?:\.\d{3})+,\d{1,4}$/.test(s))decimal=s.replace(/\./g,'').replace(',','.');
  else if(/^[1-9]\d{0,2}(?:,\d{3})+\.\d{1,4}$/.test(s))decimal=s.replace(/,/g,'');
  else if(/^[1-9]\d{0,2}(?: \d{3})+(?:[.,]\d{1,4})?$/.test(s))decimal=s.replace(/ /g,'').replace(',','.');
  else if(/^\d+(?:[.,]\d{1,4})?$/.test(s)&&!/^[1-9]\d{0,2}[.,]\d{3}$/.test(s))decimal=s.replace(',','.');
  else return null;n=Number(decimal);
 }else return null;
 return Number.isFinite(n)&&n>0&&n<=1e7?n:null;
}
const labels={girth:'circumference',circumference:'circumference','obim sadnice':'circumference',obim:'circumference',height:'height','visina sadnice':'height',visina:'height','crown diameter':'crownWidth','crown width':'crownWidth','širina krošnje':'crownWidth','prečnik krošnje':'crownWidth',pot:'potSize','pot size':'potSize','veličina saksije':'potSize',saksija:'potSize',container:'potSize','root ball':'rootBall',busen:'rootBall',delivery:'rootType','način isporuke':'rootType','root type':'rootType',form:'seedlingType','plant type':'seedlingType','tip sadnice':'seedlingType'};
function parseSpec(value){
 if(typeof value!=='string'||value.length>2000)throw Error('Specifikacija je predugačka ili neispravna.');
 const fields={},additionalParameters=[];
 for(const p of value.split(/\r?\n|;\s*| · /)){
  if(!clean(p))continue;const i=p.indexOf(':');if(i<1)throw Error('Specifikacija mora imati naziv parametra i vrednost (npr. Height: 300 cm).');
  const label=clean(p.slice(0,i)),v=clean(p.slice(i+1));if(!v||/^(?:nije navedeno|unknown|n\/a|—|-)$/i.test(v))continue;
  if(label.length>100||v.length>600)throw Error('Parametar je predugačak.');
  const key=labels[norm(label)];
  if(key==='seedlingType'){
   const f=norm(v),kind=/^(standard|std)$/.test(f)?'standard':/^(multistem|multi stem|multi-stem)$/.test(f)?'multistem':'';
   if(kind){if(fields[key]&&fields[key]!==kind)throw Error('Konflikt parametra: '+label);fields[key]=kind;}else additionalParameters.push({label,value:v});
  }else if(key){if(v.length>100)throw Error('Parametar je predugačak: '+label);if(fields[key]&&norm(fields[key])!==norm(v))throw Error('Konflikt parametra: '+label);fields[key]=v;}
  else if(!/price|cena|vat|pdv/i.test(label))additionalParameters.push({label,value:v});
 }
 if(!Object.keys(fields).length&&!additionalParameters.length)throw Error('Nedostaju potvrđeni parametri sadnice.');
 if(additionalParameters.length>40)throw Error('Previše dodatnih parametara.');
 return {...fields,additionalParameters};
}
function rowReason(name,spec,p){if(!botanical(name))return 'Proveri botanički naziv';if(p===null)return 'Cena nije validna ili nije navedena';try{parseSpec(spec)}catch(e){return e.message}return '';}
function readRfq(rows,request,expected,{automatic=false}={}){
 if(!request||!Array.isArray(request.items)||!request.id)throw Error('Izaberi evidentirani zahtev.');
 if(!rows.slice(0,18).some(r=>r.some(v=>clean(v)==='RFQ / '+request.id)))throw Error('RFQ oznaka u dokumentu se ne poklapa.');
 const hdr=rows[17]||[];if(norm(hdr[1])!=='plant'||norm(hdr[7])!=='unit price (eur)')throw Error('Zaglavlje nije originalni RFQ obrazac.');
 const seen=new Set(),results=[],items=new Map();
 for(const item of request.items)if(!items.has(item.offerId))items.set(item.offerId,item);
 for(let i=18;i<rows.length;i++){
  const r=rows[i]||[];if(!clean(r[1]))continue;let spec=String(r[3]??'');let j=i+1;
  while(j<rows.length&&!clean(rows[j]?.[1])&&clean(rows[j]?.[3])){spec+=String(rows[j][3]);j++;}
  const id=clean(r[11]),item=items.get(id),p=price(r[7]);let reason='';const alternative=!!(automatic&&item&&(norm(r[1])!==norm(item.latinName)||clean(spec)!==clean(expected(item))));
  if(!item)reason='Nepoznata skrivena oznaka stavke';else if(seen.has(id))reason='Duplikat stavke';else if(!alternative&&norm(r[1])!==norm(item.latinName))reason='Izmenjen botanički naziv';else if(!alternative&&clean(spec)!==clean(expected(item)))reason='Izmenjena specifikacija — proveriti alternativu';else if(Number(r[5])!==Number(String(item.quantity).replace(',','.')))reason='Izmenjena količina';else if(!['pcs','kom'].includes(norm(r[6])))reason='Nepotvrđena jedinica';else if(clean(r[10])!=='EUR')reason='Nepotvrđena valuta';else reason=rowReason(clean(r[1]),spec,p);
  if(id)seen.add(id);results.push({row:i+1,endRow:j,name:clean(r[1]),spec,price:p,offerId:id,plantId:alternative?'':item?.plantId||'',...(alternative?{classification:'new-alternative',alternativeForOfferId:id}:{}),reason,eligible:!reason});i=j-1;
 }
 return results;
}
function generic(rows){
 let h=-1,idx={};
 for(let i=0;i<Math.min(rows.length,60);i++){
  const r=(rows[i]||[]).map(norm);
  const n=r.findIndex(v=>['plant','plant name','botanical name','latin name','latinski naziv','biljka'].includes(v));
  const p=r.findIndex(v=>['unit price (eur)','unit price eur','price eur','cena eur','cena (eur)','unit price','jedinična cena'].includes(v));
  const s=r.findIndex(v=>['specifications','specification','parametri','parametri sadnice','specifikacija'].includes(v));
  const u=r.findIndex(v=>['unit','jed','jed.','jedinica'].includes(v)),c=r.findIndex(v=>['currency','valuta'].includes(v));
  if(n>=0&&p>=0&&s>=0&&u>=0&&(r[p].includes('eur')||c>=0)){h=i;idx={n,p,s,u,c,eur:r[p].includes('eur')};break}
 }
 if(h<0)throw Error('Nema nedvosmislenih kolona: botanički naziv, specifikacija, jedinica i jedinična cena u EUR. Potrebna ručna obrada izvornog dokumenta.');
 return rows.slice(h+1).flatMap((r,i)=>{
  const name=clean(r[idx.n]);if(!name)return [];
  if(['plant','plant name','botanical name','latin name','latinski naziv','biljka'].includes(norm(name)))return [];
  const spec=String(r[idx.s]??''),p=price(r[idx.p]),explicitCurrency=idx.c<0?'':clean(r[idx.c]).toUpperCase(),currency=explicitCurrency||(idx.eur?'EUR':''),unit=norm(r[idx.u]);
  const reason=idx.eur&&explicitCurrency&&explicitCurrency!=='EUR'?'Valuta u redu nije ista kao u zaglavlju':currency!=='EUR'?'Valuta nije EUR':!['pcs','pc','kom','piece','pieces','st','stück'].includes(unit)?'Nepotvrđena jedinica':rowReason(name,spec,p);
  return [{row:h+i+2,name,spec,price:p,offerId:'',plantId:'',reason,eligible:!reason}];
 });
}
function sourceKey(e,nurseryId){return [nurseryId,e.sourceSha256,e.sheetIndex,e.row].join('|')}
function offerId(meta,r){return 'rfq-offer-'+meta.nurseryId+'-'+meta.hash.slice(0,24)+'-'+(r.sheetIndex||0)+'-'+r.row}
// Build fresh indexes for each preview and again at confirmation, in case the catalog changed.
function prepareBatch(rows,catalog,meta){
 if(!validDate(meta.date)||meta.date>today()||meta.date<'2025-01-01')throw Error('Potvrdi datum ponude između 01.01.2025. i današnjeg datuma.');
 if(!catalog.nurseries.some(n=>n.id===meta.nurseryId))throw Error('Nepoznat rasadnik.');
 if(!/^[a-f0-9]{64}$/.test(meta.hash))throw Error('Nedostaje kontrolni otisak dokumenta.');
 if(!meta.fileName||meta.fileName.length>300)throw Error('Nedostaje naziv izvornog dokumenta.');
 if(!Array.isArray(rows)||rows.length>10000)throw Error('Najviše 10.000 redova po uvozu.');
 const byName=new Map(),existing=new Set(),keys=new Set();
 for(const plant of catalog.plants){
  const name=norm(plant.latinName);
  // null means ambiguous, undefined means a new plant.
  byName.set(name,byName.has(name)?null:plant);
 }
 for(const o of catalog.offers){
  existing.add(o.id);
  if(o.sourceEvidence)keys.add(sourceKey(o.sourceEvidence,o.nurseryId));
 }
 return {byName,existing,keys};
}
function checkBatchRow(r,meta,index,plant){
 const reason=rowReason(r.name,r.spec,price(r.price));if(reason)throw Error(reason+': '+r.name);
 if(!Number.isInteger(r.row)||r.row<1||!Number.isInteger(r.sheetIndex??0)||(r.sheetIndex??0)<0)throw Error('Neispravan izvorni red/list.');
 const id=offerId(meta,r);if(!idOk(id))throw Error('Predugačka oznaka rasadnika.');
 const key=sourceKey({sourceSha256:meta.hash,sheetIndex:r.sheetIndex??0,row:r.row},meta.nurseryId);
 if(index.existing.has(id)||index.keys.has(key))return null;
 if(plant===null)throw Error('Više biljaka sa istim nazivom: '+r.name);
 if(r.plantId&&plant?.id!==r.plantId)throw Error('Identitet biljke se promenio: '+r.name);
 return {id,key};
}
function previewRows(rows,catalog,meta){
 const index=prepareBatch(rows,catalog,meta);
 return rows.map(r=>{
  const plant=index.byName.get(norm(r.name));
  const row={...r,existingPlantId:plant?.id??null,selected:false};
  if(row.eligible){
   try{
    if(!checkBatchRow(r,meta,index,plant)){row.eligible=false;row.reason='Ovaj izvorni red je već unet.';}
   }catch(e){row.eligible=false;row.reason=e.message;}
  }
  return row;
 });
}
function makeBatch(rows,catalog,meta){
 const index=prepareBatch(rows,catalog,meta),plants=[],offers=[];
 const confirmedAt=new Date().toISOString();
 for(const r of rows.filter(r=>r.eligible)){
  const name=norm(r.name);
  let plant=index.byName.get(name);
  const identity=checkBatchRow(r,meta,index,plant);if(!identity)continue;
  const {id,key}=identity;
  const extra=meta.automatic?{processing:'automatic',dateOrigin:meta.dateOrigin||'printed_document',...(r.quoteIdentity?{quoteIdentity:r.quoteIdentity}:{}),...(r.alternativeFor?{alternativeFor:r.alternativeFor}:{}),...(r.alternativeForOfferId?{alternativeForOfferId:r.alternativeForOfferId}:{}),...(r.rawSpecification?{rawSpecification:r.rawSpecification}:{}),...(r.quotePosition?{quotePosition:r.quotePosition}:{}),...(Number.isInteger(r.quantity)?{quantity:r.quantity}:{}),offeredName:r.name}:{};
  const evidence={...extra,kind:'confirmed_supplier_document',sourceFile:meta.fileName,sourceSha256:meta.hash,sourceDate:meta.date,sheet:clean(r.sheet||'1'),sheetIndex:r.sheetIndex||0,row:r.row,...(r.page?{page:r.page}:{}),requestId:meta.requestId||'',confirmedAt};
  if(!plant){const plantId='rfq-plant-'+meta.hash.slice(0,24)+'-'+(r.sheetIndex||0)+'-'+r.row;plant={id:plantId,latinName:r.name,commonName:'',category:'',description:'',synonyms:[],searchAliases:[],demo:false};index.byName.set(name,plant);plants.push(plant);}
  const fields=parseSpec(r.spec);
  const offer={id,plantId:plant.id,nurseryId:meta.nurseryId,...fields,price:price(r.price),currency:'EUR',currencyStatus:'confirmed',unit:'kom',source:'Potvrđena ponuda rasadnika / '+(meta.requestId||'lokalni uvoz'),sourceDate:meta.date,sourceFile:meta.fileName,sourcePeriod:meta.date.slice(0,4),priceKind:'quoted',dataOrigin:'rasadnici-rfq-odgovor',dataAccuracyNote:meta.automatic?automaticNote(evidence):'Ručno potvrđen izvorni dokument; dostupnost i rok isporuke nisu pretpostavljeni.',recordStatus:'active',specification:r.spec,sourceEvidence:evidence,demo:false};
  offers.push(offer);index.existing.add(id);index.keys.add(key);
 }
 return {schemaVersion:1,kind:'demetra-rfq-import',createdAt:confirmedAt,plants,offers};
}
function automaticNote(e){return 'Automatski obrađen privatni izvor.'+(e.dateOrigin==='receipt_date'?' Datum je datum prijema, ne datum izdavanja.':'')+(e.alternativeFor||e.alternativeForOfferId?' Alternativa za '+(e.alternativeFor?'poziciju '+e.alternativeFor:'stavku zahteva')+'; nije zamena tražene stavke.':'')+' Dostupnost i rok isporuke nisu pretpostavljeni.';}
function automaticEvidence(e){
 if(e.processing!=='automatic')return {};
 if(!['printed_document','receipt_date'].includes(e.dateOrigin))throw Error('Neispravno poreklo datuma.');
 const out={processing:'automatic',dateOrigin:e.dateOrigin,offeredName:clean(e.offeredName).slice(0,240)};
 if(e.alternativeForOfferId){if(!idOk(e.alternativeForOfferId))throw Error('Neispravan identitet RFQ alternative.');out.alternativeForOfferId=e.alternativeForOfferId;}
 if(e.quoteIdentity){
  const q=e.quoteIdentity;if(typeof q.number!=='string'||!/^\d{1,30}$/.test(q.number)||typeof q.project!=='string'||!idOk(q.project)||typeof e.quotePosition!=='string'||!/^\d+(?:\.\d+)?$/.test(e.quotePosition)||!Number.isInteger(e.quantity)||e.quantity<1||typeof e.rawSpecification!=='string'||!e.rawSpecification||e.rawSpecification.length>2000)throw Error('Neispravan identitet revizije.');
  Object.assign(out,{quoteIdentity:{number:q.number,project:q.project},quotePosition:e.quotePosition,quantity:e.quantity,rawSpecification:e.rawSpecification});
  if(e.alternativeFor){if(typeof e.alternativeFor!=='string'||!/^\d+(?:\.\d+)?$/.test(e.alternativeFor))throw Error('Neispravna alternativa.');out.alternativeFor=e.alternativeFor;}
 }
 return out;
}
function validateBatch(batch,catalog){
 if(batch?.schemaVersion!==1||batch.kind!=='demetra-rfq-import'||!Array.isArray(batch.plants)||!Array.isArray(batch.offers)||batch.plants.length>10000||batch.offers.length>10000)throw Error('Neispravan paket uvoza.');
 const newPlants=[],newOffers=[],plants=new Map(catalog.plants.map(p=>[p.id,p])),offers=new Map(catalog.offers.map(o=>[o.id,o]));
 const keys=new Map(catalog.offers.filter(o=>o.sourceEvidence).map(o=>[sourceKey(o.sourceEvidence,o.nurseryId),o]));
 for(const p of batch.plants){
  if(!idOk(p.id)||!p.id.startsWith('rfq-plant-')||!botanical(p.latinName))throw Error('Neispravna nova biljka.');
  if(plants.has(p.id)){if(norm(plants.get(p.id).latinName)!==norm(p.latinName))throw Error('Konflikt identiteta biljke: '+p.id);continue;}
  const item={id:p.id,latinName:p.latinName,commonName:'',category:'',description:'',synonyms:[],searchAliases:[],demo:false};plants.set(item.id,item);newPlants.push(item);
 }
 for(const o of batch.offers){
  const e=o.sourceEvidence;
  if(!idOk(o.id)||!plants.has(o.plantId)||!catalog.nurseries.some(n=>n.id===o.nurseryId)||o.dataOrigin!=='rasadnici-rfq-odgovor'||o.recordStatus!=='active'||o.priceKind!=='quoted'||o.currency!=='EUR'||o.currencyStatus!=='confirmed'||o.unit!=='kom'||price(o.price)===null||typeof o.price!=='number')throw Error('Neispravna ponuda: '+o.id);
  if(e?.kind!=='confirmed_supplier_document'||!/^[a-f0-9]{64}$/.test(e.sourceSha256)||!validDate(e.sourceDate)||e.sourceDate!==o.sourceDate||e.sourceDate>today()||e.sourceDate<'2025-01-01'||typeof e.sourceFile!=='string'||!e.sourceFile||e.sourceFile.length>300||e.sourceFile!==o.sourceFile||!Number.isInteger(e.row)||e.row<1||!Number.isInteger(e.sheetIndex)||e.sheetIndex<0||typeof e.sheet!=='string'||e.sheet.length>300||e.page!==undefined&&(!Number.isInteger(e.page)||e.page<1)||!Number.isFinite(Date.parse(e.confirmedAt)))throw Error('Nedostaje validan dokaz izvora: '+o.id);
  if(o.id!==offerId({nurseryId:o.nurseryId,hash:e.sourceSha256},{sheetIndex:e.sheetIndex,row:e.row}))throw Error('Oznaka ponude ne odgovara izvoru.');
  const fields=parseSpec(o.specification);
  for(const [key,value] of Object.entries(fields))if(JSON.stringify(o[key])!==JSON.stringify(value))throw Error('Parametri ne odgovaraju izvornoj specifikaciji: '+o.id);
  const previous=offers.get(o.id)||keys.get(sourceKey(e,o.nurseryId));
  if(previous){if(previous.plantId!==o.plantId||previous.nurseryId!==o.nurseryId||previous.price!==o.price||norm(previous.specification)!==norm(o.specification)||previous.sourceDate!==o.sourceDate||previous.sourceEvidence?.sourceSha256!==e.sourceSha256)throw Error('Postojeći zapis se ne sme prepisati: '+o.id);continue;}
  const auto=automaticEvidence(e);
  const item={id:o.id,plantId:o.plantId,nurseryId:o.nurseryId,...fields,price:o.price,currency:'EUR',currencyStatus:'confirmed',unit:'kom',source:'Potvrđena ponuda rasadnika / '+(clean(e.requestId)||'lokalni uvoz'),sourceDate:e.sourceDate,sourceFile:e.sourceFile,sourcePeriod:e.sourceDate.slice(0,4),priceKind:'quoted',dataOrigin:'rasadnici-rfq-odgovor',dataAccuracyNote:auto.processing?automaticNote(auto):'Ručno potvrđen izvorni dokument; dostupnost i rok isporuke nisu pretpostavljeni.',recordStatus:'active',specification:o.specification,sourceEvidence:{...auto,kind:e.kind,sourceFile:e.sourceFile,sourceSha256:e.sourceSha256,sourceDate:e.sourceDate,sheet:e.sheet,sheetIndex:e.sheetIndex,row:e.row,...(e.page?{page:e.page}:{}),requestId:clean(e.requestId).slice(0,100),confirmedAt:e.confirmedAt},demo:false};
  newOffers.push(item);offers.set(item.id,item);keys.set(sourceKey(e,item.nurseryId),item);
 }
 const linked=new Set(newOffers.map(o=>o.plantId));
 return {schemaVersion:1,kind:'demetra-rfq-import',createdAt:new Date().toISOString(),plants:newPlants.filter(p=>linked.has(p.id)),offers:newOffers};
}
function mergeCatalog(catalog,batch){const cleanBatch=validateBatch(batch,catalog);return {...catalog,plants:[...catalog.plants,...cleanBatch.plants],offers:[...catalog.offers,...cleanBatch.offers]};}
return {readRfq,generic,previewRows,makeBatch,validateBatch,mergeCatalog,parseSpec,price,validDate,sourceKey,norm};
});
