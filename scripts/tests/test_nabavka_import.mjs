import {extractLorbergBristol,previewLorbergRevision} from '../../assets/nabavka-revision.mjs';
import {planQuoteRevision} from '../plan-nabavka-revision.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import {resolve,join} from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {applyImport,FILES} from '../apply-nabavka-import.mjs';
const require=createRequire(import.meta.url),root=resolve(import.meta.dirname,'../..');
const C=require('../../assets/nabavka-import-core.js'),Q=require('../../assets/moja-ponuda-core.js');
const X=require('../../assets/vendor/xlsx-0.20.3.full.min.js'),Zip=require('../../assets/vendor/jszip-3.10.1.min.js');
const Recommend=require('../../assets/brza-preporuka-core.js');
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(join(root,p),'utf8'));
const plants=read('data/biljke.json'),offers=read('data/kataloske-stavke.json'),nurseries=read('data/rasadnici.json');
const catalog={plants:plants.plants,offers:offers.offers,nurseries:nurseries.nurseries};
const p=plants.plants.find(p=>p.latinName==='Acer campestre');
const items=[Q.normalizeItem({plantId:p.id,offerId:offers.offers.find(o=>o.plantId===p.id).id,latinName:p.latinName,quantity:'3',parameters:[['Tip sadnice','Standard'],['Obim sadnice','18–20 cm'],['Visina sadnice','300–350 cm'],['Veličina saksije','90 L']]}),Q.normalizeItem({plantId:'test-plant',offerId:'test-offer',latinName:'Tilia cordata',quantity:'2',parameters:[['Tip sadnice','Multistem'],['Visina sadnice','250–300 cm']]})];
const request={id:'RFQ-QA-20261217',items};
const meta={hash:'a'.repeat(64),fileName:'reviewed-offer.xlsx',nurseryId:'arbor',date:'2026-12-16'};
const rows=[['Botanical name','Specification','Unit','Unit price (EUR)'],[p.latinName,'Height: 300 cm; Girth: 18-20 cm','pcs',1],['Quercus testensis','Height: 100 cm','pcs','12,50']];

test('actual RFQ template exports and filled XLSX imports with exact variant identity',async()=>{
 const bytes=Buffer.from(await Q.buildRfqXlsx(fs.readFileSync(join(root,'assets/moja-ponuda-template.xlsx')),items,request.id,Zip));
 const book=X.read(bytes,{type:'buffer'}),sheet=book.Sheets[book.SheetNames[0]];
 assert.equal(book.SheetNames.length,1);
 let parsed=C.readRfq(X.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true,range:0}),request,Q.rfqParameters);
 assert.equal(parsed.length,2);assert(parsed.every(r=>!r.eligible));
 for(const [i,r] of parsed.entries())sheet['H'+r.row]={t:'n',v:75+i};
 const filled=X.write(book,{type:'buffer',bookType:'xlsx'});
 const round=X.read(filled,{type:'buffer'});
 parsed=C.readRfq(X.utils.sheet_to_json(round.Sheets[round.SheetNames[0]],{header:1,defval:'',blankrows:true,range:0}),request,Q.rfqParameters);
 assert(parsed.every(r=>r.eligible),JSON.stringify(parsed));
 assert.deepEqual(parsed.map(r=>r.offerId),items.map(i=>i.offerId));
 assert.deepEqual(parsed.map(r=>r.price),[75,76]);
 const content=await Zip.loadAsync(bytes,{checkCRC32:true});
 assert((await content.file('xl/worksheets/sheet1.xml').async('string')).includes(request.id));
 if(process.env.DEMETRA_QUOTE_TEST_OUTPUT){fs.mkdirSync(process.env.DEMETRA_QUOTE_TEST_OUTPUT,{recursive:true});fs.writeFileSync(join(process.env.DEMETRA_QUOTE_TEST_OUTPUT,'provera-nabavka.xlsx'),bytes);}
});

test('RFQ altered dimensions, name, quantity and identity are blocked',async()=>{
 const bytes=await Q.buildRfqXlsx(fs.readFileSync(join(root,'assets/moja-ponuda-template.xlsx')),items,request.id,Zip);
 const book=X.read(bytes,{type:'array'}),base=X.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:'',blankrows:true,range:0});
 for(const [col,value] of [[1,'Acer rubrum'],[3,'Height: 999 cm'],[5,500],[6,'kg'],[10,'USD'],[11,'wrong']]){
  const changed=structuredClone(base);changed[18][7]=45;changed[18][col]=value;
  assert.equal(C.readRfq(changed,request,Q.rfqParameters)[0].eligible,false);
 }
 assert.throws(()=>C.readRfq(base,{...request,id:'RFQ-WRONG'},Q.rfqParameters));
});

test('structured rows reject ambiguous prices, conflicting currencies and missing units/specifications',()=>{
 assert.equal(C.price('1.234'),null);assert.equal(C.price('1,234'),null);assert.equal(C.price('1.234,56'),1234.56);
 for(const value of ['=5+4','1e3',-1,0,NaN,Infinity])assert.equal(C.price(value),null);
 assert.throws(()=>C.parseSpec('300 cm'));assert.throws(()=>C.parseSpec('Height: 300; Height: 500'));
 const parsed=C.generic([...rows,['Quercus robur','Height: 300','kg',10],['Quercus robur','300','pcs',10]]);
 assert.deepEqual(parsed.map(r=>r.eligible),[true,true,false,false]);
 assert.equal(C.generic([['Plant','Specifications','Unit','Unit price (EUR)','Currency'],['Acer campestre','Height: 300','pcs',30,'USD']])[0].eligible,false);
 assert.throws(()=>C.generic([['Plant','Price'],['Acer campestre',40]]));
});

test('preview isolates invalid rows and confirmation rechecks the latest catalog',()=>{
 const [known,fresh]=C.generic(rows);
 const parsed=[{...known,selected:true},fresh,{...known,row:4,plantId:'outdated-id'},
  {...known,row:5,eligible:false,reason:'Formula'},{...known,row:6,price:0},{...fresh,row:0}];
 const before=structuredClone(parsed),preview=C.previewRows(parsed,catalog,meta);
 assert.deepEqual(parsed,before);
 assert(preview.every(r=>r.selected===false));
 assert.deepEqual(preview.map(r=>r.eligible),[true,true,false,false,false,false]);
 assert.equal(preview[0].existingPlantId,p.id);assert.equal(preview[1].existingPlantId,null);
 assert.match(preview[2].reason,/Identitet biljke/);assert.equal(preview[3].reason,'Formula');
 assert.match(preview[4].reason,/Cena/);assert.match(preview[5].reason,/izvorni red/);
 const conflict={...catalog,plants:[...catalog.plants,{id:'other',latinName:'  Acer   campestre  '}]};
 assert.throws(()=>C.makeBatch(preview,conflict,meta),/Više biljaka/);
 const [ambiguous,valid]=C.previewRows(parsed,conflict,meta);
 assert.equal(ambiguous.existingPlantId,null);assert.equal(ambiguous.eligible,false);
 assert.match(ambiguous.reason,/Više biljaka/);assert.equal(valid.eligible,true);
 const merged=C.mergeCatalog(catalog,C.makeBatch(preview,catalog,meta));
 assert(C.previewRows(parsed.slice(0,2),merged,meta).every(r=>!r.eligible&&r.existingPlantId&&/već unet/.test(r.reason)));
 assert.throws(()=>C.previewRows(parsed,catalog,{...meta,date:'2026-02-30'}),/datum/);
});

test('10,000 rows scan the catalog once per pass and reuse each new card across variants',()=>{
 let namesRead=0,offersRead=0;
 const sample={nurseries:catalog.nurseries,plants:[{id:p.id,get latinName(){namesRead++;return p.latinName;}}],
  offers:[{get id(){offersRead++;return 'archived';}}]};
 const parsed=C.generic(rows),many=Array.from({length:10000},(_,i)=>({...parsed[i%2],row:i+2,price:i+1}));
 const preview=C.previewRows(many,sample,meta);
 assert.equal(namesRead,1);assert.equal(offersRead,1);
 assert.equal(preview.length,10000);assert(preview.every(r=>r.eligible&&!r.selected));
 const batch=C.makeBatch(preview,sample,meta);
 assert.equal(namesRead,2);assert.equal(offersRead,2);
 assert.equal(batch.offers.length,10000);assert.equal(batch.plants.length,1);
 assert.equal(batch.offers[9998].plantId,p.id);assert.equal(batch.offers[9999].plantId,batch.plants[0].id);
 assert.throws(()=>C.previewRows([...many,parsed[0]],sample,meta),/10.000/);
});

test('append-only batch retains archive, adds a card and €1 price, and deduplicates document sheets',()=>{
 const before=JSON.stringify(catalog),parsed=C.generic(rows).map(r=>({...r,sheet:'Offer',sheetIndex:0}));
 const batch=C.makeBatch(parsed,catalog,meta),merged=C.mergeCatalog(catalog,batch);
 assert.equal(batch.plants.length,1);assert.equal(batch.offers.length,2);assert.equal(JSON.stringify(catalog),before);
 assert.deepEqual(merged.offers.slice(0,catalog.offers.length),catalog.offers);
 assert.equal(Recommend.validPurchasePrice(batch.offers[0]),true);
 assert.equal(Recommend.validPurchasePrice({...batch.offers[0],dataOrigin:'rasadnici-ponude-zip'}),false);
 assert.equal(C.makeBatch(parsed,merged,meta).offers.length,0);
 assert.equal(C.validateBatch(batch,merged).offers.length,0);
 const sheet2=C.makeBatch(parsed.map(r=>({...r,sheet:'Other',sheetIndex:1})),merged,meta);
 assert.equal(sheet2.offers.length,2);assert.equal(sheet2.plants.length,0);
 for(const change of [{price:8},{sourceDate:'2026-12-15'},{height:'999 cm'}]){
  const altered=structuredClone(batch);Object.assign(altered.offers[0],change);assert.throws(()=>C.validateBatch(altered,merged));
 }
 assert.throws(()=>C.makeBatch(parsed,catalog,{...meta,date:'2026-02-30'}));
 assert.throws(()=>C.makeBatch(parsed,catalog,{...meta,date:'2099-01-01'}));
 assert.throws(()=>C.makeBatch(parsed,catalog,{...meta,nurseryId:'unknown'}));
});

test('real catalog publication preview/write/repeat preserves every existing record and extends approved scope',()=>{
 const dir=fs.mkdtempSync(join(os.tmpdir(),'demetra-import-'));
 try{
  for(const name of [...FILES,'data/rasadnici.json','index.html']){fs.mkdirSync(resolve(dir,name,'..'),{recursive:true});fs.copyFileSync(join(root,name),join(dir,name));}
  const original=new Map(FILES.map(f=>[f,fs.readFileSync(join(dir,f),'utf8')]));
  const batch=C.makeBatch(C.generic(rows).map(r=>({...r,sheet:'Offer',sheetIndex:0})),catalog,meta);
  const preview=applyImport(dir,batch);assert.deepEqual(preview.added,{plants:1,offers:2});
  for(const [file,value] of original)assert.equal(fs.readFileSync(join(dir,file),'utf8'),value);
  const applied=applyImport(dir,batch,{write:true});assert.equal(applied.files.length,4);
  const after=JSON.parse(fs.readFileSync(join(dir,'data/kataloske-stavke.json'),'utf8'));
  assert.deepEqual(after.offers.slice(0,offers.offers.length),offers.offers);
  assert.equal(after.offers.length,offers.offers.length+2);
  assert.deepEqual(applyImport(dir,batch,{write:true}).files,[]);
  const committed=FILES.map(f=>fs.readFileSync(join(dir,f),'utf8'));
  const conflicting=structuredClone(batch);conflicting.offers[0].price=999;
  assert.throws(()=>applyImport(dir,conflicting,{write:true}));
  assert.deepEqual(FILES.map(f=>fs.readFileSync(join(dir,f),'utf8')),committed);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('all 28 contact entries have dated evidence and unresolved suppliers have no autofilled email',()=>{
 assert.equal(nurseries.nurseries.length,28);
 let confirmed=0;
 for(const n of nurseries.nurseries){const v=n.contactVerification;assert(v,n.id);assert(C.validDate(v.checkedAt)&&v.checkedAt>='2026-12-17',n.id);assert(v.sourceUrls.length);assert(v.sourceUrls.every(u=>/^https?:\/\//.test(u)));assert.equal(v.deliveryTested,false);if(v.status==='verified_public_source'){assert.match(n.contact,/^[^\s@]+@[^\s@]+\.[^\s@]+$/);confirmed++;}else assert.equal(n.contact,'');}
 assert(confirmed>=24);
 assert.equal(nurseries.nurseries.find(n=>n.id==='rasadnik-zica').contact,'975rasadnikzica@gmail.com');
});

test('supplier revisions keep alternatives separate and route only ambiguous rows to review',()=>{
 const row={position:'1',name:'Acer campestre',spec:'Girth: 18-20 cm',kind:'exact',unit:'piece',quantity:4,currency:'EUR',price:125};
 const alt={...row,position:'1.1',alternativeFor:'1',kind:'alternative',spec:'Girth: 20-25 cm'};
 const q={nurseryId:'test',projectKey:'test',quoteNumber:'42',date:'2026-12-03',rows:[row]};
 const compare=(rows,date='2026-12-16')=>planQuoteRevision(q,{...q,date,rows}).map(r=>r.classification);
 assert.deepEqual(compare([row,alt]),['unchanged','new-alternative']);
 assert.deepEqual(compare([row,{...alt,alternativeFor:'2'}]),['unchanged','review']);
 assert.deepEqual(compare([{...row,price:130}]),['revised']);
 assert.deepEqual(compare([{...row,price:130}],'2026-12-03'),['review']);
 assert.deepEqual(compare([{...row,currency:'CHF'}]),['review']);
 assert.deepEqual(compare([{...row,spec:alt.spec}]),['review']);
 assert.deepEqual(compare([{...row,availability:'unavailable',price:null}]),['unavailable']);
 assert.deepEqual(compare([{...row,availability:'unavailable',price:null}],'2026-12-03'),['review']);
 assert.deepEqual(compare([row,row]),['review']);
 assert.deepEqual(compare([]),['absent']);
 assert.deepEqual(compare([row],'2026-12-03'),['unchanged']);
});

test('Lorberg PDF text preview links plant records but cannot mutate offers',()=>{
 const pages=[{page:2,ocr:false,rows:[
  ['Lorberg Quality Plants','date','16.12.2026'],
  ['Quotation no.','332807'],
  ['Bristol Park // ex nursery'],
  ['pos.','quant. unit','description / quality','UP / EUR','TP / EUR'],
  ['1','3 Stk.','Acer campestre','120,00','360,00'],
  ['Sol 5xv mDb','20-25'],
  ['1.1','3 Stk.','- Alternativposition -','200,00','(600,00)'],
  ['Acer campestre'],
  ['Sol 5xv mDb 25-30']
 ]}];
 const quote=extractLorbergBristol(pages,'2026-12-16');
 assert.throws(()=>extractLorbergBristol(pages,'2026-12-03'),/datum/);
 assert.equal(extractLorbergBristol([{...pages[0],ocr:true}],'2026-12-16'),null);
 const catalog={plants:[{id:'plant-maple',latinName:'Acer campestre'}],offers:[{plantId:'plant-maple',nurseryId:'lorberg',price:120,currency:'EUR',availability:'Ponuđeno 3 kom',specification:'Sol 5xv mDb 20-25',sourceDate:'2026-12-03',sourceEvidence:{row:'1',sourceFile:'Angebot-Nr 332807.pdf',offeredName:'Acer campestre'}}]};
 const before=JSON.stringify(catalog),results=previewLorbergRevision(quote,catalog);
 assert.deepEqual(results.map(r=>[r.classification,r.existingPlantId]),[['unchanged','plant-maple'],['new-alternative','plant-maple']]);
 assert.equal(JSON.stringify(catalog),before);
});

test('first Lorberg offer finds cards without comparing unrelated offer numbers',()=>{
 const line={position:'10',name:'Acer campestre',spec:'Sol 20-25',quantity:2,price:45,currency:'EUR',kind:'exact',unit:'piece'};
 const incoming={date:'2026-12-18',quoteNumber:'999999',projectKey:'bristol-park',nurseryId:'lorberg',rows:[line,{...line,position:'10.1',kind:'alternative',alternativeFor:'10',spec:'Sol 25-30'},{...line,position:'11',name:'Tilia cordata'},{...line,position:'12',currency:'CHF'}]};
 const unrelated={nurseryId:'lorberg',sourceDate:'2026-12-03',sourceEvidence:{sourceFile:'Angebot-Nr 332807.pdf',row:'10',offeredName:line.name},plantId:'maple',price:45,currency:'EUR',specification:line.spec,availability:'Ponuđeno 2 kom'};
 for(const offers of [[],[unrelated]]){
  const catalog={offers,plants:[{id:'maple',latinName:line.name}]};
  const before=JSON.stringify(catalog);
  assert.deepEqual(previewLorbergRevision(incoming,catalog).map(x=>[x.classification,x.existingPlantId,x.firstOffer]),[
   ['new-exact','maple',true],['new-alternative','maple',true],['new-exact',null,true],['review','maple',true]
  ]);
  assert.equal(JSON.stringify(catalog),before);
 }
});

test('a published Lorberg row with identical source hash is unchanged even if projected quantity is missing',()=>{
 const h='a'.repeat(64);
 const line={position:'1',name:'Acer campestre',spec:'Sol 20-25',quantity:2,price:50,currency:'EUR',kind:'exact',unit:'piece'};
 const quote={nurseryId:'lorberg',quoteNumber:'332807',projectKey:'bristol-park',date:'2026-12-16',rows:[line]};
 const offer={nurseryId:'lorberg',plantId:'existing-maple',sourceDate:quote.date,price:50,currency:'EUR',specification:line.spec,availability:'Aktuelni lager nije potvrđen.',sourceEvidence:{row:'1',sourceFile:'Angebot-Nr 332807.pdf',sourceSha256:h,sourceRawName:line.name}};
 const catalog={plants:[{id:'existing-maple',latinName:'Acer campestre'}],offers:[offer]};
 assert.equal(previewLorbergRevision(quote,catalog,h)[0].classification,'unchanged');
 assert.equal(previewLorbergRevision(quote,catalog,'b'.repeat(64))[0].classification,'review');
 assert.equal(previewLorbergRevision({...quote,rows:[{...line,price:51}]},catalog,h)[0].classification,'review');
});
