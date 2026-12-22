import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {previewNativePdf} from './pdf-native.mjs';
import {documentDate} from './date-evidence.mjs';
const require=createRequire(import.meta.url);
const Core=require('../../assets/nabavka-import-core.js');
const Quote=require('../../assets/moja-ponuda-core.js');
const X=require('../../assets/vendor/xlsx-0.20.3.full.min.js');
const Zip=require('../../assets/vendor/jszip-3.10.1.min.js');
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const hash=b=>createHash('sha256').update(b).digest('hex');
const now=()=>new Date().toISOString();
const error=(status,code)=>Object.assign(Error(code),{status,code});
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const blank=()=>({version:1,requests:[],attachments:[],confirmed:{schemaVersion:1,kind:'demetra-rfq-import',createdAt:now(),plants:[],offers:[]}});
const address=v=>typeof v==='string'?v.trim().toLowerCase():'';
const sameSet=(a,b)=>Array.isArray(a)&&a.length===b.length&&JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const safeId=v=>typeof v==='string'&&/^[A-Za-z0-9_+=-]{1,2048}$/.test(v);
const fileName=v=>String(v||'').replace(/[\\/\r\n]/g,'_').slice(0,300);
const baseCatalog=()=>({plants:read(path.join(repo,'data/biljke.json')).plants,offers:read(path.join(repo,'data/kataloske-stavke.json')).offers,nurseries:read(path.join(repo,'data/rasadnici.json')).nurseries});
const workbook=async(items,id)=>Buffer.from(await Quote.buildRfqXlsx(fs.readFileSync(path.join(repo,'assets/moja-ponuda-template.xlsx')),items,id,Zip));
export function createCentral(config,{graph,getCatalog=baseCatalog,buildWorkbook=workbook}={}){
 if(!config.centralDir)return null;
 const dir=path.resolve(config.centralDir);
 if(!path.isAbsolute(config.centralDir)||dir===repo||dir.startsWith(repo+path.sep))throw Error('Private archive must be outside repository');
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const real=fs.realpathSync(dir);if(real===repo||real.startsWith(repo+path.sep))throw Error('Private archive must be outside repository');
 if(process.platform!=='win32'&&(fs.statSync(real).mode&0o077))throw Error('Private archive directory must have mode 0700');
 const statePath=path.join(real,'registry.json'),files=path.join(real,'documents');fs.mkdirSync(files,{mode:0o700,recursive:true});
 let state=fs.existsSync(statePath)?read(statePath):blank();
 if(state.version!==1||!Array.isArray(state.requests)||!Array.isArray(state.attachments)||!Array.isArray(state.confirmed?.offers)||!Array.isArray(state.confirmed?.plants))throw Error('Invalid private registry');
 let tail=Promise.resolve(),timer,stopping=false,lastPoll=null;
 const serialize=fn=>{const next=tail.then(fn);tail=next.catch(()=>{});return next;};
 function persist(next){
  const tmp=path.join(real,'.registry-'+randomUUID());
  try{const fd=fs.openSync(tmp,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(next));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(tmp,statePath);state=next;}
  finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
 }
 function mutate(fn){const next=structuredClone(state);fn(next);persist(next);}
 function saveBytes(bytes){
  const sha=hash(bytes),p=path.join(files,sha);
  if(!fs.existsSync(p)){const fd=fs.openSync(p,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
  if(hash(fs.readFileSync(p))!==sha)throw Error('Archive checksum mismatch');
  return sha;
 }
 function loadBytes(sha){if(!/^[a-f0-9]{64}$/.test(sha))throw error(400,'invalid_hash');const b=fs.readFileSync(path.join(files,sha));if(hash(b)!==sha)throw error(500,'archive_checksum_mismatch');return b;}
 const merged=()=>({...Core.mergeCatalog(getCatalog(),state.confirmed),quoteRevisions:state.attachments.map(a=>a.preview?.revision?.quote).filter(Boolean)});
 const request=id=>{const r=state.requests.find(x=>x.id===id);if(!r)throw error(404,'request_not_found');return r;};
 const attachment=id=>{const a=state.attachments.find(x=>x.id===id);if(!a)throw error(404,'attachment_not_found');return a;};
 function parseExcel(a,r){
  if(!/\.(xlsx|xls|ods)$/i.test(a.name))return {mode:'pdf-operator-review',rows:[],warnings:['PDF requires existing PDF/OCR module and operator review']};
  const bytes=loadBytes(a.sha256),magic=bytes.subarray(0,8).toString('hex');
  if(/\.xls$/i.test(a.name)?!magic.startsWith('d0cf11e0a1b11ae1'):!magic.startsWith('504b0304'))throw error(415,'invalid_workbook');
  const book=X.read(bytes,{type:'buffer',cellFormula:true,cellDates:false});
  if(book.SheetNames.length>50)throw error(413,'too_many_sheets');
  const rows=[],warnings=[],dateText=[];
  // A damaged/mismatched RFQ cannot be silently downgraded to a free-format offer.
  let rfqDetected=false, genericDetected=false;
  for(const [sheetIndex,name] of book.SheetNames.entries()){
   const sheet=book.Sheets[name];if(!sheet['!ref'])continue;
   const range=X.utils.decode_range(sheet['!ref']);if(range.e.r>15000||range.e.c>100)throw error(413,'workbook_too_large');
   const raw=X.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});
   const rfqShape=raw.slice(0,18).some(line=>line.some(v=>/^RFQ\s*\//i.test(String(v).trim()))) || (String(raw[17]?.[1]).trim().toLowerCase()==='plant'&&String(raw[17]?.[7]).trim().toLowerCase()==='unit price (eur)');
   dateText.push(...raw.slice(0,18).map(r=>r.map(String).join(' ')));
   let parsed;
   try{
    if(rfqShape){rfqDetected=true;parsed=Core.readRfq(raw,r,Quote.rfqParameters,{automatic:true});}
    else {parsed=Core.generic(raw);genericDetected=true;}
   }catch(e){warnings.push(name+': '+e.message);continue;}
   for(const row of parsed){
    for(let line=row.row-1;line<(row.endRow||row.row);line++)for(let col=0;col<=range.e.c;col++){
     if(rfqShape&&col===8)continue;const cell=sheet[X.utils.encode_cell({r:line,c:col})];
     if(cell?.f||cell?.t==='e'){row.eligible=false;row.reason='Formula or spreadsheet error';}
    }
    rows.push({...row,sheet:name,sheetIndex});
   }
  }
  if(rows.length>10000)throw error(413,'too_many_rows');
  if(rfqDetected&&genericDetected){return {mode:'rfq-excel',rows:[],warnings:['Mixed RFQ and standalone workbook; inspect original.']};}
  return {mode:rfqDetected?'rfq-excel':rows.length?'generic-excel':'operator-review',rows,warnings,dateInfo:documentDate(rfqDetected?'':dateText.join('\n'),a.receivedAt)};
 }
 // Normal ingestion is one atomic private transaction, independent of the UI.
 async function processDocument(rec,r){
  const catalog=merged();
  try{rec.preview=/\.pdf$/i.test(rec.name)?await previewNativePdf(path.join(files,rec.sha256),rec,catalog):parseExcel(rec,r);}
  catch{rec.preview={mode:'operator-review',rows:[],warnings:['Automatsko čitanje nije uspelo; original je sačuvan.']};}
  const {rows=[],dateInfo}=rec.preview;
  const date=dateInfo?.date;
  const added={plants:[],offers:[]};let view=catalog;
  const handled=[],exceptions=[];
  const keys=new Set(catalog.offers.filter(o=>o.sourceEvidence).map(o=>Core.sourceKey(o.sourceEvidence,o.nurseryId)));
  for(const row of rows){
   const key=row.sheetIndex+':'+row.row;
   const exact=view.plants.filter(p=>Core.norm(p.latinName)===Core.norm(row.name));
   if(exact.length===1)row.existingPlantId=exact[0].id;
   if(['unchanged','absent','unavailable'].includes(row.classification)){row.processingStatus=row.classification;continue;}
   if(!row.eligible||!date){row.processingStatus='exception';row.reason=row.reason||dateInfo?.reason||'Podaci nisu jednoznačni';exceptions.push(key);continue;}
   if(exact.length>1){row.processingStatus='exception';row.reason='Više kartica sa istim botaničkim nazivom';exceptions.push(key);continue;}
   const sourceKey=Core.sourceKey({sourceSha256:rec.sha256,sheetIndex:row.sheetIndex,row:row.row},rec.nurseryId);
   if(keys.has(sourceKey)){row.processingStatus='already-recorded';handled.push(key);continue;}
   try{
    const draft=Core.makeBatch([row],view,{hash:rec.sha256,fileName:rec.name,date,nurseryId:rec.nurseryId,requestId:r?.id||'',automatic:true,dateOrigin:dateInfo.dateOrigin});
    const clean=Core.validateBatch(draft,view);
    added.plants.push(...clean.plants);added.offers.push(...clean.offers);
    view={...view,plants:[...view.plants,...clean.plants],offers:[...view.offers,...clean.offers]};
    row.existingPlantId=clean.offers[0]?.plantId||row.existingPlantId;
    row.processingStatus=clean.offers.length?'recorded-private':'already-recorded';
    keys.add(sourceKey);handled.push(key);
   }catch(e){row.processingStatus='exception';row.reason=e.message;exceptions.push(key);}
  }
  rec.processedVersion=2;rec.confirmedRows=handled;rec.offerIds=added.offers.map(o=>o.id);rec.confirmedDate=date||null;rec.confirmedAt=now();
  const hasExceptions=exceptions.length>0||!rows.length||rec.preview.warnings?.length>0;
  rec.status=hasExceptions?(handled.length?'partially-confirmed':'review-required'):'confirmed';
  rec.automaticSummary={recorded:added.offers.length,newCards:added.plants.length,exceptions:exceptions.length,handled:handled.length};
  mutate(s=>{
   s.confirmed.plants.push(...added.plants);s.confirmed.offers.push(...added.offers);
   const index=s.attachments.findIndex(a=>a.id===rec.id);if(index>=0)s.attachments[index]=rec;else s.attachments.push(rec);
  });
 }
 async function poll(){
  if(!config.live)throw error(409,'graph_not_activated');
  let pages=0,added=0,partial=false,skip=0;
  const pending=[];
  // Re-scan the bounded inbox; persistent attachment hashes make repeated scans idempotent.
  for(;pages<40;pages++){
   const page=await graph('/mailFolders/inbox/messages?$top=25&$skip='+skip+'&$orderby=receivedDateTime%20desc&$select=id,subject,from,receivedDateTime,hasAttachments');
   for(const m of page.value||[]){
    if(!m.hasAttachments||!safeId(m.id))continue;
    const ids=String(m.subject||'').match(/\bRFQ-[A-Za-z0-9-]+\b/g)||[];
    const sender=address(m.from?.emailAddress?.address);
    const matches=state.requests.filter(r=>ids.includes(r.id)&&r.recipients.some(n=>n.email===sender&&['accepted','uncertain','sending'].includes(n.status)));
    // A standalone quote from a uniquely verified sender is also eligible for review.
    // Unknown/non-matching RFQ IDs or ambiguous senders must never be guessed.
    let r=null,recipient=null;
    if(matches.length===1){r=matches[0];recipient=r.recipients.find(n=>n.email===sender);}
    else if(!ids.length&&config.recipients.includes(sender)){
     const known=new Set(getCatalog().nurseries.filter(n=>address(n.contact)===sender&&n.contactVerification?.status==='verified_public_source').map(n=>n.id));
     for(const request of state.requests)for(const n of request.recipients)if(n.email===sender&&['accepted','uncertain','sending'].includes(n.status))known.add(n.nurseryId);
     if(known.size===1)recipient={nurseryId:[...known][0],email:sender};
    }
    if(!recipient)continue;
    const list=await graph('/messages/'+encodeURIComponent(m.id)+'/attachments?$select=id,name,contentType,size,isInline');
    if(list['@odata.nextLink'])partial=true;
    for(const item of list.value||[]){
     if(item.isInline||!safeId(item.id)||!(/\.(xlsx|xls|ods|pdf)$/i.test(item.name||''))||item.size>10*1024*1024)continue;
     if(state.attachments.some(a=>a.messageId===m.id&&a.graphId===item.id))continue;
     const a=await graph('/messages/'+encodeURIComponent(m.id)+'/attachments/'+encodeURIComponent(item.id),{limit:16*1024*1024});
     if(a['@odata.type']!=='#microsoft.graph.fileAttachment'||typeof a.contentBytes!=='string')continue;
     const name=fileName(a.name),bytes=Buffer.from(a.contentBytes,'base64');
     if(!/\.(xlsx|xls|ods|pdf)$/i.test(name)||!bytes.length||bytes.length>10*1024*1024)continue;
     const sha256=saveBytes(bytes);
     if([...state.attachments,...pending].some(v=>v.nurseryId===recipient.nurseryId&&v.sha256===sha256))continue;
     const rec={id:randomUUID(),requestId:r?.id||'',nurseryId:recipient.nurseryId,messageId:m.id,graphId:item.id,name,sha256,sender,receivedAt:m.receivedDateTime||null,archivedAt:now(),status:'review-required'};
     pending.push(rec);
    }
   }
   if(!page['@odata.nextLink'])break;
   skip+=25;if(pages===39)partial=true;
  }
  const previous=state.attachments.filter(a=>!a.processedVersion&&a.status==='review-required'&&!(a.confirmedRows||[]).length);
  const work=[...previous.map(a=>structuredClone(a)),...pending].sort((a,b)=>String(a.receivedAt||a.archivedAt).localeCompare(String(b.receivedAt||b.archivedAt)));
  for(const rec of work){await processDocument(rec,rec.requestId?request(rec.requestId):null);if(pending.includes(rec))added++;}
  return {added,partial,pages:Math.min(pages+1,40)};
 }
 async function trackedPoll(){
  try{const result=await poll();lastPoll={at:now(),...result,error:null};return result;}
  catch(e){lastPoll={at:now(),error:e.code||'poll_failed'};throw e;}
 }
 async function route(method,url,input){
  const p=url.pathname;
  if(method==='GET'&&p==='/api/central/status')return {configured:true,live:config.live,sendEnabled:config.centralSend===true,pollSeconds:config.pollSeconds||0,requests:state.requests.length,attachments:state.attachments.length,confirmed:state.confirmed.offers.length,lastPoll};
  if(method==='GET'&&p==='/api/central/requests')return {requests:state.requests};
  if(method==='GET'&&p==='/api/central/inbox')return {attachments:state.attachments};
  if(method==='GET'&&p==='/api/central/catalog')return {batch:state.confirmed};
  const exportWorkbook=/^\/api\/central\/requests\/(RFQ-[A-Za-z0-9-]+)\/workbook$/.exec(p);
  if(method==='GET'&&exportWorkbook){const r=request(exportWorkbook[1]);return {name:r.id+'.xlsx',sha256:r.workbookSha256,contentBytes:loadBytes(r.workbookSha256).toString('base64')};}
  const get=/^\/api\/central\/attachments\/([a-f0-9-]+)$/.exec(p);
  if(method==='GET'&&get){const a=attachment(get[1]);return {...a,contentBytes:loadBytes(a.sha256).toString('base64')};}
  if(method==='POST'&&p==='/api/central/requests'){
   if(!Array.isArray(input?.items)||!input.items.length||input.items.length>500||!Array.isArray(input.recipients)||!input.recipients.length||input.recipients.length>100)throw error(400,'invalid_request');
   const catalog=merged(),recipients=input.recipients.map(n=>{
    const email=address(n.email);if(!config.recipients.includes(email)||!catalog.nurseries.some(x=>x.id===n.nurseryId))throw error(403,'recipient_not_allowed');
    return {nurseryId:n.nurseryId,email,status:'prepared'};
   });
   if(new Set(recipients.map(n=>n.email)).size!==recipients.length||new Set(recipients.map(n=>n.nurseryId)).size!==recipients.length)throw error(400,'duplicate_recipient');
   const items=input.items.map(x=>{
    const offer=catalog.offers.find(o=>o.id===x.offerId),plant=catalog.plants.find(v=>v.id===x.plantId);
    if(!offer||!plant||offer.plantId!==plant.id||plant.latinName!==x.latinName||!Number.isFinite(Number(String(x.quantity).replace(',','.')))||Number(String(x.quantity).replace(',','.'))<=0)throw error(400,'invalid_item');
    const i=Quote.normalizeItem({...x,sourcePrice:null,price:'',priceEdited:true,details:[],note:''});
    return {offerId:i.offerId,plantId:i.plantId,latinName:i.latinName,parameters:i.parameters,quantity:i.quantity};
   });
   if(new Set(items.map(i=>i.offerId)).size!==items.length)throw error(400,'duplicate_item');
   const id='RFQ-'+now().slice(0,10).replace(/-/g,'')+'-'+randomUUID().slice(0,8).toUpperCase();
   const bytes=await buildWorkbook(items,id);if(bytes.length>2*1024*1024)throw error(413,'request_workbook_too_large');
   const r={id,createdAt:now(),items,recipients,workbookSha256:saveBytes(bytes)};
   mutate(s=>s.requests.push(r));return r;
  }
  const send=/^\/api\/central\/requests\/(RFQ-[A-Za-z0-9-]+)\/send$/.exec(p);
  if(method==='POST'&&send){
   if(!config.live||!config.centralSend)throw error(409,'sending_not_activated');
   const r=request(send[1]);
   if(input?.approve!==true||!sameSet(input.recipientEmails,r.recipients.map(n=>n.email)))throw error(400,'explicit_approval_required');
   const contentBytes=loadBytes(r.workbookSha256).toString('base64');
   for(const recipient of r.recipients){
    if(recipient.status!=='prepared')continue;
    if(!config.recipients.includes(recipient.email))throw error(403,'recipient_not_allowed');
    mutate(s=>{const n=s.requests.find(x=>x.id===r.id).recipients.find(x=>x.email===recipient.email);n.status='sending';n.approvedAt=now();});
    try{
     await graph('/sendMail',{method:'POST',body:{message:{subject:'Request for Quotation | DEMETRA RB | '+r.id,body:{contentType:'Text',content:'Dear Nursery Partner,\n\nPlease find attached our request for quotation.\n\nKind regards,\nDEMETRA RB\noffice@demetrarb.com'},toRecipients:[{emailAddress:{address:recipient.email}}],attachments:[{'@odata.type':'#microsoft.graph.fileAttachment',name:r.id+'.xlsx',contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',contentBytes}]},saveToSentItems:true}});
     mutate(s=>{const n=s.requests.find(x=>x.id===r.id).recipients.find(x=>x.email===recipient.email);n.status='accepted';n.acceptedAt=now();});
    }catch{
     mutate(s=>{const n=s.requests.find(x=>x.id===r.id).recipients.find(x=>x.email===recipient.email);n.status='uncertain';n.reviewRequiredAt=now();});
     break; // No automatic retry or continuation after an ambiguous outcome.
    }
   }
   return request(r.id);
  }
  if(method==='POST'&&p==='/api/central/poll')return trackedPoll();
  const confirm=/^\/api\/central\/attachments\/([a-f0-9-]+)\/confirm$/.exec(p);
  if(method==='POST'&&confirm){
   if(input?.approve!==true)throw error(400,'explicit_approval_required');
   const a=attachment(confirm[1]),r=a.requestId?request(a.requestId):null,catalog=merged();
   if(a.status==='confirmed')return {alreadyConfirmed:true};
   if(a.confirmedDate&&a.confirmedDate!==input.date)throw error(409,'confirmed_date_conflict');
   let batch,handled=[];
   if(['rfq-excel','generic-excel','pdf-native','pdf-revision'].includes(a.preview.mode)){
    if(!Array.isArray(input.rows)||!input.rows.length||input.rows.some(v=>typeof v!=='string'))throw error(400,'select_reviewed_rows');
    const chosen=a.preview.rows.filter(v=>v.eligible&&(!a.processedVersion||v.processingStatus==='exception')&&input.rows.includes(v.sheetIndex+':'+v.row));
    if(chosen.length!==new Set(input.rows).size)throw error(400,'invalid_reviewed_rows');
    handled=chosen.map(v=>v.sheetIndex+':'+v.row);
    batch=Core.makeBatch(chosen,catalog,{hash:a.sha256,fileName:a.name,date:input.date,nurseryId:a.nurseryId,requestId:r?.id||''});
   }else{
    // Only an actual PDF may use the browser/OCR review path. Do not bypass a damaged RFQ.

    if(!/\.pdf$/i.test(a.name))throw error(400,'unsupported_excel_layout');
    batch=input.batch;
    if(!Array.isArray(batch?.offers)||!batch.offers.length||batch.offers.some(o=>o.nurseryId!==a.nurseryId||o.sourceFile!==a.name||o.sourceEvidence?.sourceSha256!==a.sha256||o.sourceEvidence?.requestId!==(r?.id||'')||o.sourceDate!==input.date))throw error(400,'source_evidence_mismatch');
   }
   const clean=Core.validateBatch(batch,catalog);
   const allHandled=[...new Set([...(a.confirmedRows||[]),...handled])];
   const parsed=['rfq-excel','generic-excel','pdf-native','pdf-revision'].includes(a.preview.mode);
   const complete=parsed?a.preview.rows.filter(v=>v.eligible).every(v=>allHandled.includes(v.sheetIndex+':'+v.row))&&a.preview.rows.every(v=>v.eligible):input.complete===true;
   mutate(s=>{s.confirmed.plants.push(...clean.plants);s.confirmed.offers.push(...clean.offers);const v=s.attachments.find(x=>x.id===a.id);v.status=complete?'confirmed':'partially-confirmed';v.confirmedDate=input.date;v.confirmedRows=allHandled;v.confirmedAt=now();v.offerIds=[...new Set([...(v.offerIds||[]),...clean.offers.map(o=>o.id)])];});
   return {added:{plants:clean.plants.length,offers:clean.offers.length},status:complete?'confirmed-private-catalog':'partial-private-catalog'};
  }
  throw error(404,'not_found');
 }
 function start(){
  if(config.live&&config.pollSeconds&&!timer&&!stopping){
   const tick=()=>{if(!stopping&&!pollPending){pollPending=true;serialize(trackedPoll).catch(()=>{}).finally(()=>{pollPending=false;});}};tick();timer=setInterval(tick,config.pollSeconds*1000);timer.unref();
  }
 }
 let pollPending=false;
 return {handle:(method,url,input)=>serialize(()=>route(method,url,input)),start,stop(){stopping=true;if(timer)clearInterval(timer);}};
}
