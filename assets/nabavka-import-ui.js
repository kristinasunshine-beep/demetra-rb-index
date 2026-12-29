(function(){
'use strict';
const Core=window.DemetraRfqImport,KEY='demetra-rb-index:nabavka-imports:v1';
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const empty=()=>({schemaVersion:1,kind:'demetra-rfq-import',createdAt:new Date().toISOString(),plants:[],offers:[]});
let xlsxLoading;
async function loadXlsx(){
 if(window.XLSX)return window.XLSX;
 if(!xlsxLoading)xlsxLoading=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=new URL('./assets/vendor/xlsx-0.20.3.full.min.js',document.baseURI).href;s.onload=()=>resolve(window.XLSX);s.onerror=()=>{xlsxLoading=null;reject(Error('Excel modul nije dostupan.'));};document.head.append(s);});
 return xlsxLoading;
}
function checkFile(file){
 if(!file||file.size>25*1024*1024||!file.size)throw Error('Izaberi dokument koji nije prazan, do 25 MB.');
 const extension=/\.(xlsx|xls|ods|pdf)$/i.exec(file.name)?.[1].toLowerCase();
 if(!extension)throw Error('Podržani su XLSX, XLS, ODS i PDF dokumenti.');
 return extension;
}
async function readDocument(file,request,onProgress=()=>{},signal,revisionContext){
 const extension=checkFile(file);
 const bytes=await file.arrayBuffer(),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
 const rows=[],warnings=[];
 if(extension==='pdf'){
  if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw Error('Sadržaj nije PDF dokument.');
  if(request)throw Error('Za PDF izaberi „Ponuda ili cenovnik“. Odgovor na evidentirani zahtev možeš proveriti u originalnom Excel obrascu.');
  const {extractPdfRows}=await import('./pdf-import.mjs');
  const pages=[];
  await extractPdfRows(bytes,{signal,onProgress,onPage:p=>pages.push(p)});
  if(revisionContext?.nurseryId==='lorberg'){
   const {extractLorbergBristol,previewLorbergRevision}=await import('./nabavka-revision.mjs?v=20261222-1');
   const quote=extractLorbergBristol(pages,revisionContext.date);
   if(quote)return {rows:[],warnings,hash,fileName:file.name,extension,revision:{quote,decisions:previewLorbergRevision(quote,revisionContext.catalog,hash)}};
  }
  let lastHeader=null;
  for(const p of pages){
   let sourceRows=p.rows,offset=0,parsed;
   try{parsed=Core.generic(sourceRows);lastHeader=sourceRows.find(r=>r.some(v=>/^(?:unit price(?: \(eur\)| eur)?|price eur|cena \(eur\)|cena eur|jedinična cena)$/i.test(String(v).trim())))||lastHeader;}
   catch(e){if(lastHeader){sourceRows=[lastHeader,...sourceRows];offset=-1;try{parsed=Core.generic(sourceRows)}catch{warnings.push('Strana '+p.page+': '+e.message);continue;}}else{warnings.push('Strana '+p.page+': '+e.message);continue;}}
   rows.push(...parsed.map(r=>({...r,row:r.row+offset,sheet:'PDF strana '+p.page,sheetIndex:p.page-1,page:p.page,ocr:p.ocr})));
  }
 }else{
  const magic=[...new Uint8Array(bytes.slice(0,8))].map(b=>b.toString(16).padStart(2,'0')).join('');
  if(extension==='xls'?!magic.startsWith('d0cf11e0a1b11ae1'):!magic.startsWith('504b0304'))throw Error('Sadržaj ne odgovara Excel/ODS dokumentu. Sačuvaj datoteku u izvornom tabelarnom formatu.');
  const X=await loadXlsx(),book=X.read(bytes,{type:'array',cellFormula:true,cellDates:false,dense:false});
  if(book.SheetNames.length>50)throw Error('Najviše 50 radnih listova po dokumentu.');
  for(let index=0;index<book.SheetNames.length;index++){
   const name=book.SheetNames[index],sheet=book.Sheets[name];if(!sheet['!ref'])continue;
   const range=X.utils.decode_range(sheet['!ref']);if(range.e.r>15000||range.e.c>100)throw Error('List '+name+' prelazi limit 15.000 redova / 100 kolona.');
   const sourceRows=X.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:true,range:0});
   if(!sourceRows.some(r=>r.some(v=>String(v).trim())))continue;
   let parsed;
   try{parsed=request?Core.readRfq(sourceRows,request,window.DemetraQuoteCore.rfqParameters):Core.generic(sourceRows);}
   catch(e){warnings.push('List '+name+': '+e.message);continue;}
   for(const r of parsed){
    let formula=false;
    for(let line=r.row-1;line<(r.endRow||r.row);line++)for(let col=0;col<=range.e.c;col++){
     // The RFQ amount column may contain a supplier's total formula. It is never imported.
     if(request&&col===8)continue;
     const cell=sheet[X.utils.encode_cell({r:line,c:col})];if(cell?.f||cell?.t==='e'){formula=true;break;}
    }
    if(formula){r.eligible=false;r.reason='Formula ili Excel greška u izvornom redu — potrebna provera iznosa.';}
    rows.push({...r,sheet:name,sheetIndex:index});
   }
  }
 }
 if(signal?.aborted)throw new DOMException('Obrada je prekinuta.','AbortError');
 if(rows.length>10000)throw Error('Najviše 10.000 prepoznatih redova po dokumentu.');
 if(!rows.length)throw Error(warnings.join(' ')||'Nema jednoznačno prepoznatih cenovnih redova. Proveri kolone i originalni dokument.');
 return {rows,warnings,hash,fileName:file.name,extension};
}

 // Independent local copy of confirmed rows, not the original supplier documents.
 const backupDB='demetra-rb-index:nabavka-backup:v1',backupStore='snapshots';
 function includesLedger(a,b){
  return ['plants','offers'].every(k=>{
   const ids=new Map(a[k].map(v=>[v.id,JSON.stringify(v)]));
   return b[k].every(v=>ids.get(v.id)===JSON.stringify(v));
  });
 }
 function backupTransaction(next){
  return new Promise((resolve,reject)=>{
   let db,tx,finished=false,result=null;
   const finish=(error)=>{
    if(finished)return;finished=true;clearTimeout(timer);if(db)db.close();
    error?reject(error):resolve(result);
   };
   const timer=setTimeout(()=>{try{tx?.abort()}catch{}finish(Error('Rezervno čuvanje nije dostupno.'));},3000);
   try{
    const open=indexedDB.open(backupDB,1);
    open.onupgradeneeded=()=>{if(!open.result.objectStoreNames.contains(backupStore))open.result.createObjectStore(backupStore);};
    open.onerror=()=>finish(open.error||Error('Rezervno čuvanje nije dostupno.'));
    open.onsuccess=()=>{
     db=open.result;if(finished){db.close();return;}
     try{
      tx=db.transaction(backupStore,next?'readwrite':'readonly');
      const store=tx.objectStore(backupStore),get=store.get('latest');
      tx.oncomplete=()=>finish();
      tx.onabort=tx.onerror=()=>finish(tx.error||Error('Rezervna kopija nije sačuvana.'));
      get.onsuccess=()=>{
       result=get.result??null;if(!next)return;
       try{
        if(result&&!includesLedger(next,result)){tx.abort();return;}
        store.put(next,'latest');
       }catch{tx.abort();}
      };
     }catch(e){finish(e);}
    };
   }catch(e){finish(e);}
  });
 }

function create(config){
 let ledger=empty(),storageError='',backupWarning='',primaryRaw=null,ready=false,preview=null,busy=false,controller=null,generation=0;
 let host,file=null,page=0,message='',kind='';
 const fields={nursery:'',date:'',request:''},pageSize=60;
 const el=id=>host?.querySelector('#'+id);
 function status(text,tone=''){
  message=text;kind=tone;
  const area=el('rfq-import-status');if(!area)return;
  area.textContent=text;area.dataset.tone=tone;
 }
 function isoDate(raw){
  const value=raw.trim(),parts=value.match(/^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})\.?$/)||value.match(/^(\d{2})(\d{2})(\d{4})$/);
  return parts?parts[3]+'-'+parts[2].padStart(2,'0')+'-'+parts[1].padStart(2,'0'):value;
 }
 const displayDate=iso=>iso.split('-').reverse().join('.')+'.';
 const icon=path=>'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
 const uploadIcon=icon('M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5');
 const checkIcon=icon('M5 12l4 4L19 6');
 const calendarIcon=icon('M4 5h16v16H4zM4 10h16M8 3v4m8-4v4');
 function render(target){
  host=target;
  const nurseries=config.getCatalog()?.nurseries||[],history=config.getHistory();
  host.innerHTML='<header class="rfq-import-heading"><div><h2 tabindex="-1" id="rfq-import-title">Uvezi ponudu rasadnika</h2>'+
   '<p>Cene i kartice se dodaju samo na ovom uređaju, posle tvoje potvrde. Raniji zapisi ostaju sačuvani.</p></div>'+
   '<button type="button" id="rfq-import-export" hidden>'+icon('M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5')+'Izvezi unose (JSON)</button></header>'+
   '<div class="rfq-import-fields"><label>Rasadnik<select id="rfq-import-nursery" required><option value="">Izaberi rasadnik</option>'+nurseries.map(n=>'<option value="'+escape(n.id)+'">'+escape(n.name)+'</option>').join('')+'</select></label>'+
   '<div><label for="rfq-import-date">Datum ponude</label><div class="rfq-date-wrap"><input type="text" id="rfq-import-date" inputmode="numeric" placeholder="dd.mm.gggg." autocomplete="off" maxlength="14" required aria-describedby="rfq-import-status">'+
   '<label class="rfq-calendar">'+calendarIcon+'<input type="date" id="rfq-import-picker" aria-label="Izaberi datum iz kalendara" min="2025-01-01" max="'+window.DemetraQuoteCore.localDate()+'"></label></div></div>'+
   '<label>Vrsta dokumenta<select id="rfq-import-request"><option value="">Ponuda ili cenovnik</option>'+history.map(h=>'<option value="'+escape(h.id)+'">Odgovor na '+escape(h.id)+'</option>').join('')+'</select></label></div>'+
   '<div class="rfq-drop" id="rfq-import-drop"><input type="file" hidden id="rfq-import-file" accept=".xlsx,.xls,.ods,.pdf">'+
   '<button type="button" id="rfq-import-choose"><span class="rfq-drop-icon"></span><span class="rfq-drop-copy"><strong></strong><small></small></span><span class="rfq-pick-label"></span></button>'+
   '<button type="button" id="rfq-import-clear" aria-label="Ukloni dokument" title="Ukloni dokument" hidden>'+icon('M6 6l12 12M6 18 18 6')+'</button>'+
   '<button type="button" id="rfq-import-cancel" hidden>Prekini obradu</button></div>'+
   '<p id="rfq-import-warning" class="rfq-import-warning"></p><p id="rfq-import-status" role="status" aria-live="polite"></p><div id="rfq-import-preview"></div>';
  for(const name of Object.keys(fields))el('rfq-import-'+name).value=fields[name];
  el('rfq-import-picker').value=isoDate(fields.date);
  host.addEventListener('change',onChange);
  host.addEventListener('click',onClick);
  host.addEventListener('input',onDateInput);
  host.addEventListener('keydown',onEnter);
  const drop=el('rfq-import-drop');
  for(const type of ['dragover','dragleave','drop'])drop.addEventListener(type,handleDrop);
  if(preview)renderPreview();
  status(message,kind);setBusy(busy);
 }
 function showFile(){
  const choose=el('rfq-import-choose');
  choose.querySelector('.rfq-drop-icon').innerHTML=file?checkIcon:uploadIcon;
  choose.querySelector('strong').textContent=file?file.name:'Prevuci ponudu ovde';
  choose.querySelector('small').textContent=file?fileSize(file.size):'XLSX, XLS, ODS ili PDF · do 25\u00a0MB';
  choose.querySelector('.rfq-pick-label').textContent=file?'Zameni dokument':'Izaberi dokument';
  el('rfq-import-clear').hidden=!file||busy;
 }
 function fileSize(bytes){
  return bytes>=1048576?(bytes/1048576).toLocaleString('sr-Latn-RS',{maximumFractionDigits:1})+' MB':Math.ceil(bytes/1024)+' KB';
 }
 function setBusy(value){
  busy=value;if(!host)return;
  host.setAttribute('aria-busy',String(value));
  for(const name of ['file','choose','nursery','date','picker','request'])el('rfq-import-'+name).disabled=value;
  el('rfq-import-cancel').hidden=!value||!controller;
  showFile();updateApply();
 }
 function updateApply(){
  if(!host)return;
  el('rfq-import-warning').textContent=storageError||backupWarning;
  const download=el('rfq-import-export');
  download.hidden=!ledger.offers.length||!!storageError;download.disabled=busy||!ready;
  const apply=el('rfq-import-apply');if(!apply)return;
  const count=preview.rows.filter(r=>r.eligible&&r.selected).length;
  el('rfq-import-count').textContent='Izabrano '+count+' od '+preview.rows.length;
  const confirm=el('rfq-import-confirm');
  confirm.disabled=busy||!count;
  apply.disabled=busy||!ready||!!storageError||!confirm.checked||!count;
 }
 function renderPreview(){
  if(!preview)return;
  if(preview.revision){renderRevision();labelTable();return;}
  const start=page*pageSize,end=Math.min(start+pageSize,preview.rows.length);
  const valid=preview.rows.filter(r=>r.eligible).length;
  const nav=preview.rows.length<=pageSize?'':'<div class="rfq-page"><button type="button" data-page="-1" '+(!page?'disabled':'')+'>Prethodna</button><span>'+(start+1)+'–'+end+' / '+preview.rows.length+'</span><button type="button" data-page="1" '+(end===preview.rows.length?'disabled':'')+'>Sledeća</button></div>';
  el('rfq-import-preview').innerHTML='<h3 tabindex="-1">Pregled stavki</h3><p>'+valid+' od '+preview.rows.length+' redova može da se uveze.</p>'+(preview.warnings.length?'<p class="rfq-import-warning">'+escape(preview.warnings.join(' '))+'</p>':'')+
   '<div class="rfq-table-wrap"><table class="rfq-table"><thead><tr><th>Unesi</th><th>Izvor</th><th>Biljka i specifikacija</th><th>EUR / kom</th><th>Provera</th></tr></thead><tbody>'+preview.rows.slice(start,end).map((r,i)=>'<tr><td><input type="checkbox" aria-label="Unesi '+escape(r.name)+' red '+r.row+'" data-import-select="'+(start+i)+'" '+(r.selected?'checked ':'')+(r.eligible?'':'disabled')+'></td><td>'+escape(r.sheet)+' · '+r.row+(r.ocr?' · OCR':'')+'</td><td><strong>'+escape(r.name)+'</strong><small class="rfq-import-spec">'+escape(r.spec)+'</small></td><td>'+escape(r.price?.toLocaleString('sr-Latn-RS',{maximumFractionDigits:6})??'—')+'</td><td>'+escape(r.reason||'Uporedi sa originalom')+(r.existingPlantId?'<small class="rfq-import-spec">'+cardLink(r.existingPlantId)+'</small>':'')+'</td></tr>').join('')+'</tbody></table></div>'+nav+
   (valid?'<div class="rfq-review"><div><strong id="rfq-import-count" aria-live="polite"></strong><label class="rfq-import-confirm"><input type="checkbox" id="rfq-import-confirm">Potvrđujem da se rasadnik, datum, biljke, specifikacije i cene po komadu slažu sa originalom.</label></div><button type="button" id="rfq-import-apply" disabled>Sačuvaj izabrane stavke</button></div>':'');
  labelTable();updateApply();
 }
 function labelTable(){
  const table=el('rfq-import-preview').querySelector('table');
  const labels=Array.from(table.tHead.rows[0].cells,c=>c.textContent);
  for(const row of table.tBodies[0].rows)Array.from(row.cells,(cell,i)=>{cell.dataset.label=labels[i];});
 }

 const revisionLabels={'unchanged':'Nepromenjeno','new-alternative':'Nova alternativa','new-exact':'Nova tačna stavka','revised':'Izmenjeni uslovi','absent':'Nije navedeno u ovoj verziji','unavailable':'Označeno kao nedostupno','review':'Potrebna provera'};
 const revisionReasons={'alternative-without-base-position':'Nije navedena veza sa osnovnom stavkom','unknown-or-ambiguous-base-position':'Osnovna stavka nije jednoznačna','identity-or-specification-changed':'Promenjen naziv, specifikacija ili uloga stavke','same-day-conflict':'Različiti podaci sa istim datumom','duplicate-position':'Duplirana oznaka pozicije','incomplete-source-row':'Izvorni red nije potpuno pročitan','unconfirmed-price-quantity-or-currency':'Cena, količina ili valuta nije potvrđena'};
 function cardLink(id){return id?'<a href="#plant='+encodeURIComponent(id)+'">Otvori postojeću karticu</a>':'Kartica nije jednoznačno pronađena';}
 function renderRevision(){
  const {quote,decisions}=preview.revision;
  const counts=new Map();for(const d of decisions)counts.set(d.classification,(counts.get(d.classification)||0)+1);
  const firstOffer=decisions[0]?.firstOffer===true;
  const labels=[...counts].map(([key,n])=>n+' · '+(revisionLabels[key]||key)).join(' | ');
  const rows=decisions.filter(d=>d.classification!=='unchanged');
  el('rfq-import-preview').innerHTML='<h3>Lorberg '+escape(quote.quoteNumber)+(firstOffer?' · Prva ponuda — nema prethodne verzije':' · poređenje verzija')+'</h3><p>'+escape(labels)+'</p>'+
   '<p>Samo pregled. Alternative ne zamenjuju tražene stavke. Izostavljeni red nije dokaz o dostupnosti. Cene u katalogu nisu menjane.</p>'+
   '<div class="rfq-table-wrap"><table class="rfq-table"><thead><tr><th>Pozicija</th><th>Biljka / specifikacija</th><th>Prethodna / nova cena (EUR)</th><th>Ishod</th><th>INDEX</th></tr></thead><tbody>'+
   rows.map(d=>{const r=d.incoming||d.previous;return '<tr><td>'+escape(d.position)+(d.incoming?.page?' · PDF '+escape(d.incoming.page):'')+'</td><td><strong>'+escape(r?.name)+'</strong><small class="rfq-import-spec">'+escape(r?.spec)+'</small></td><td>'+escape(d.previous?.price??'—')+' / '+escape(d.incoming?.price??'—')+'</td><td>'+escape(revisionLabels[d.classification]||d.classification)+(d.reason?'<small class="rfq-import-spec">'+escape(revisionReasons[d.reason]||d.reason)+'</small>':'')+'</td><td>'+cardLink(d.existingPlantId)+'</td></tr>';}).join('')+'</tbody></table></div>';
 }
 function clearPreview(){
  page=0;preview=null;el('rfq-import-preview').replaceChildren();status('');
 }
 function handleDrop(e){
  e.preventDefault();
  const active=e.type==='dragover'&&!busy;
  e.currentTarget.classList.toggle('is-dragging',active);
  if(active)e.dataTransfer.dropEffect='copy';
  if(!busy&&e.type==='drop')chooseFiles(e.dataTransfer.files);
 }
 function chooseFiles(files){
  if(busy||!files?.length)return;
  const next=files[0],multiple=files.length>1;
  el('rfq-import-file').value='';
  clearPreview();
  file=null;
  try{
   if(multiple)throw Error('Izaberi samo jedan dokument.');
   checkFile(next);
   file=next;
  }catch(err){status(err.message,'error');}
  showFile();
  if(file)void importFile();
 }
 function onDateInput(e){
  if(e.target.id!=='rfq-import-date'||busy)return;
  clearPreview();fields.date=e.target.value;
  e.target.removeAttribute('aria-invalid');
  el('rfq-import-picker').value=isoDate(fields.date);
 }
 function onEnter(e){
  if(e.target.id==='rfq-import-date'&&e.key==='Enter'){e.preventDefault();e.target.blur();}
 }
 function onChange(e){
  const t=e.target;
  if(busy)return;
  if(t.id==='rfq-import-file')chooseFiles(t.files);
  else if(t.hasAttribute('data-import-select')){
   if(preview)preview.rows[Number(t.dataset.importSelect)].selected=t.checked;
   el('rfq-import-confirm').checked=false;updateApply();
  }else if(t.id==='rfq-import-confirm')updateApply();
  else if(['rfq-import-nursery','rfq-import-date','rfq-import-picker','rfq-import-request'].includes(t.id)){
   clearPreview();
   if(t.id==='rfq-import-picker')el('rfq-import-date').value=t.value?displayDate(t.value):'';
   for(const name of Object.keys(fields))fields[name]=el('rfq-import-'+name).value;
   void importFile();
  }
 }
 async function importFile(){
  if(busy)return;
  const nurseryId=fields.nursery,date=isoDate(fields.date),requestId=fields.request;
  const valid=Core.validDate(date)&&date>='2025-01-01'&&date<=window.DemetraQuoteCore.localDate();
  const dateField=el('rfq-import-date');
  dateField.setAttribute('aria-invalid',String(!!fields.date&&!valid));
  if(fields.date&&!valid){status('Upiši datum od 01.01.2025. do danas, u obliku dd.mm.gggg.','error');return;}
  if(valid){
   fields.date=dateField.value=displayDate(date);
   el('rfq-import-picker').value=date;
  }
  if(!file)return;
  if(!ready){status('Katalog se još učitava.');return;}
  if(!nurseryId||!valid){
   status(!nurseryId&&!valid?'Izaberi rasadnik i upiši datum ponude.':!nurseryId?'Izaberi rasadnik.':'Upiši datum ponude.');
   return;
  }
  const request=config.getHistory().find(h=>h.id===requestId);
  if(requestId&&!request?.suppliers.some(n=>n.id===nurseryId)){status('Izabrani rasadnik nije primalac ovog zahteva. Proveri vrstu dokumenta.','error');return;}
  const token=++generation;controller=new AbortController();setBusy(true);status('Čitam dokument…');
  try{
   const catalog=config.getCatalog();
   const result=await readDocument(file,request,m=>{if(token===generation)status(m);},controller.signal,{nurseryId,date,catalog});
   if(token!==generation)return;
   const meta={hash:result.hash,fileName:result.fileName,date,nurseryId,requestId,extension:result.extension};
   if(!result.revision)result.rows=Core.previewRows(result.rows,catalog,meta);
   preview={...result,meta};renderPreview();
   status(result.revision?'Pregled je spreman. Ništa nije upisano.':result.rows.some(r=>r.eligible)?'Označi stavke koje želiš da sačuvaš.':'Proveri razloge u tabeli. Ništa nije upisano.');
  }catch(e){if(token===generation)status(e.name==='AbortError'?'Obrada je prekinuta.':e.message,'error');}
  finally{if(token===generation){controller=null;setBusy(false);}}
 }
 function commit(batch){
  if(storageError)throw Error(storageError);
  const clean=Core.validateBatch(batch,config.getCatalog());if(!clean.offers.length)return clean;
  const next={...empty(),plants:[...ledger.plants,...clean.plants],offers:[...ledger.offers,...clean.offers]};
  const serialized=JSON.stringify(next);if(serialized.length>4*1024*1024)throw Error('Lokalni prostor je popunjen. Ništa novo nije upisano; obrati se administratoru.');
  const previous=localStorage.getItem(KEY);
  if(previous!==primaryRaw)throw Error('Lokalni unosi su promenjeni u drugom prozoru. Osveži Index pre novog unosa.');
  try{localStorage.setItem(KEY,serialized)}catch{throw Error('Nema dovoljno lokalnog prostora ili je čuvanje blokirano. Ništa nije dodato; obrati se administratoru.');}
  try{config.applyBatch(clean)}catch(e){if(previous===null)localStorage.removeItem(KEY);else localStorage.setItem(KEY,previous);throw e;}
  ledger=next;primaryRaw=serialized;return clean;
 }
 async function onClick(e){
  const t=e.target.closest('button');if(!t)return;
  if(t.id==='rfq-import-choose'&&!busy){el('rfq-import-file').click();return;}
  if(t.id==='rfq-import-clear'&&!busy){file=null;clearPreview();showFile();el('rfq-import-choose').focus();return;}
  if(t.dataset.page&&!busy&&preview){
   page+=Number(t.dataset.page);renderPreview();el('rfq-import-preview').querySelector('h3').focus();return;
  }
  if(t.id==='rfq-import-export'&&!busy&&ready&&!storageError&&ledger.offers.length){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(ledger,null,2)],{type:'application/json'}));a.href=url;a.download='demetra-nabavka-uvozi.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);status('Paket je preuzet. Nije objavljen na GitHub-u.');return;}
  if(t.id==='rfq-import-cancel'&&controller){
   generation++;controller.abort();controller=null;file=null;clearPreview();setBusy(false);status('Obrada je prekinuta. Ništa nije upisano.');return;
  }
  if(t.id!=='rfq-import-apply'||busy||!ready||!preview||preview.revision||!el('rfq-import-confirm')?.checked)return;
  setBusy(true);
  try{
   const batch=Core.makeBatch(preview.rows.filter(r=>r.selected),config.getCatalog(),preview.meta),result=commit(batch);
   file=null;clearPreview();showFile();
   const saved='Sačuvano na uređaju. Nove kartice · '+result.plants.length+'  |  Nove cene · '+result.offers.length+'. Istorija je očuvana.';
   status(saved+' Čuvam dodatnu kopiju…');
   try{await backupTransaction(ledger);backupWarning='';status(saved+' Rezervna kopija je automatski sačuvana.');}
   catch{backupWarning='Dodatna rezervna kopija nije ažurirana. Primarni lokalni unosi su sačuvani; pokušaj će se ponoviti pri sledećem otvaranju.';status(saved+' '+backupWarning);}
  }catch(err){status(err.message||'Upis nije uspeo. Postojeći katalog nije izmenjen.','error');}
  finally{setBusy(false);}
 }
 async function restoreCatalog(catalog){
  let primary=null,backup=null,primaryFailed=false,backupFailed=false;
  try{
   primaryRaw=localStorage.getItem(KEY);
   if(primaryRaw!==null){primary=JSON.parse(primaryRaw);Core.validateBatch(primary,catalog);}
  }catch{primary=null;primaryFailed=true;storageError='Primarni lokalni unosi nisu čitljivi. Obrati se administratoru pre novih unosa.';}
  try{backup=await backupTransaction();if(backup)Core.validateBatch(backup,catalog);}
  catch{backup=null;backupFailed=true;backupWarning='Dodatna lokalna kopija trenutno nije dostupna.';}
  try{
   if(primary&&backup&&!includesLedger(primary,backup)&&!includesLedger(backup,primary)){
    ledger=primary;storageError='Lokalne kopije se razlikuju. Oba zapisa su zadržana; potrebna je provera pre novog unosa.';
   }else if(backup&&(!primary||!includesLedger(primary,backup))){
    ledger=backup;
    if(!primaryFailed){
     try{if(localStorage.getItem(KEY)!==primaryRaw)throw Error('changed');const raw=JSON.stringify(ledger);localStorage.setItem(KEY,raw);primaryRaw=raw;}
     catch{storageError='Podaci su učitani iz rezervne kopije, ali primarno čuvanje nije dostupno. Osveži Index pre novih unosa.';}
    }else{storageError='Podaci su učitani iz rezervne kopije. Oštećeni primarni zapis je zadržan; obrati se administratoru pre novih unosa.';}
   }else if(primary){ledger=primary;}
   if(!storageError&&ledger.offers.length&&(!backup||!includesLedger(backup,ledger))&&!backupFailed){
    try{await backupTransaction(ledger);backupWarning='';}
    catch{backupWarning='Dodatna lokalna kopija nije ažurirana. Primarni unosi su sačuvani.';}
   }
   return Core.mergeCatalog(catalog,ledger);
  }catch(e){storageError='Lokalni uvozi nisu učitani: '+e.message+' Sačuvani podaci su zadržani za proveru.';return catalog;}
  finally{ready=true;if(host){updateApply();if(file&&!busy&&!preview)void importFile();}}
 }
 async function syncBatch(batch){
  if(!ready||busy)throw Error('Sačekaj završetak lokalnog uvoza ili učitavanja kataloga.');
  const clean=commit(batch);
  if(clean.offers.length){try{await backupTransaction(ledger);backupWarning='';}catch{backupWarning='Dodatna lokalna kopija nije ažurirana.';}}
  updateApply();
  return clean;
 }
 return {render,restoreCatalog,syncBatch};
}
window.DemetraRfqDocuments={readDocument};
window.DemetraRfqImportUI={create};
})();
