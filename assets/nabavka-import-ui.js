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
async function readDocument(file,request,onProgress=()=>{},signal,revisionContext){
 if(!file||file.size>25*1024*1024||!file.size)throw Error('Izaberi dokument do 25 MB.');
 const extension=file.name.split('.').at(-1).toLowerCase();if(!['xlsx','xls','ods','pdf'].includes(extension))throw Error('Podržani su XLSX, XLS, ODS i PDF dokumenti.');
 const bytes=await file.arrayBuffer(),hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
 const rows=[],warnings=[];
 if(extension==='pdf'){
  if(new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')throw Error('Sadržaj nije PDF dokument.');
  if(request)throw Error('Za proveru skrivenih RFQ oznaka koristi originalni popunjeni Excel. PDF uvezi kao samostalnu ponudu uz pregled.');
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
 let host;
 const el=id=>host?.querySelector('#'+id);
 const status=m=>{if(el('rfq-import-status'))el('rfq-import-status').textContent=m;};
 function render(target){
  host=target;
  const catalog=config.getCatalog(),nurseries=catalog?.nurseries||[],history=config.getHistory();
  host.innerHTML='<h2>Uvezi ponudu rasadnika</h2><p>Dokument se obrađuje na ovom uređaju. Potvrđene stavke dodaju nove cene i kartice; raniji zapisi ostaju sačuvani. Lokalni uvozi nisu automatski objavljeni u zajedničkom katalogu.</p>'+
   '<div class="rfq-import-fields"><label>Rasadnik<select id="rfq-import-nursery"><option value="">Izaberi izdavača ponude</option>'+nurseries.map(n=>'<option value="'+escape(n.id)+'">'+escape(n.name)+'</option>').join('')+'</select></label><label>Datum na ponudi<input type="date" id="rfq-import-date" min="2025-01-01" max="'+window.DemetraQuoteCore.localDate()+'"></label><label>Vrsta dokumenta<select id="rfq-import-request"><option value="">Samostalna ponuda / cenovnik</option>'+history.map(h=>'<option value="'+escape(h.id)+'">Odgovor na '+escape(h.id)+'</option>').join('')+'</select></label></div>'+
   '<div class="rfq-actions"><button type="button" id="rfq-import-export" '+(ledger.offers.length?'':'disabled')+'>Izvezi lokalno potvrđene podatke (JSON) ↓</button></div>'+
   '<label class="rfq-file-label">Izaberi Excel ili PDF<input type="file" id="rfq-import-file" accept=".xlsx,.xls,.ods,.pdf"></label><button type="button" id="rfq-import-cancel" hidden>Prekini obradu</button><p id="rfq-import-status" role="status" aria-live="polite">'+escape(storageError||backupWarning)+'</p><div id="rfq-import-preview"></div>';
  host.addEventListener('change',onChange);host.addEventListener('click',onClick);
  if(preview){el('rfq-import-nursery').value=preview.meta.nurseryId;el('rfq-import-date').value=preview.meta.date;el('rfq-import-request').value=preview.meta.requestId;renderPreview();}
  setBusy(busy);
 }
 function setBusy(value){busy=value;if(!host)return;host.setAttribute('aria-busy',String(value));for(const id of ['rfq-import-file','rfq-import-nursery','rfq-import-date','rfq-import-request'])if(el(id))el(id).disabled=value;el('rfq-import-cancel').hidden=!value;updateApply();}
 function updateApply(){if(el('rfq-import-export'))el('rfq-import-export').disabled=busy||!ready||!ledger.offers.length||!!storageError;if(el('rfq-import-apply'))el('rfq-import-apply').disabled=busy||!ready||!!storageError||!el('rfq-import-confirm')?.checked||!preview?.rows.some(r=>r.eligible&&r.selected);}
 function renderPreview(){
  if(!preview)return;
  if(preview.revision){renderRevision();return;}
  el('rfq-import-preview').innerHTML='<h3>'+escape(preview.fileName)+'</h3><p>'+preview.rows.filter(r=>r.eligible).length+' validnih / '+preview.rows.length+' prepoznatih redova. Ručno označi stavke za unos.</p>'+(preview.warnings.length?'<p class="rfq-import-warning">'+escape(preview.warnings.join(' '))+'</p>':'')+
   '<div class="rfq-table-wrap"><table class="rfq-table"><thead><tr><th>Unesi</th><th>List / strana / red</th><th>Biljka i specifikacija</th><th>Cena EUR / kom</th><th>Provera</th></tr></thead><tbody>'+preview.rows.map((r,i)=>'<tr><td><input type="checkbox" aria-label="Unesi '+escape(r.name)+' red '+r.row+'" data-import-select="'+i+'" '+(r.selected?'checked ':'')+(r.eligible?'':'disabled')+'></td><td>'+escape(r.sheet)+' · '+r.row+(r.ocr?' · OCR':'')+'</td><td><strong>'+escape(r.name)+'</strong><small class="rfq-import-spec">'+escape(r.spec)+'</small></td><td>'+escape(r.price??'—')+'</td><td>'+escape(r.reason||'Proveri prema izvornom dokumentu')+(r.existingPlantId?'<small class="rfq-import-spec">'+cardLink(r.existingPlantId)+'</small>':'')+'</td></tr>').join('')+'</tbody></table></div>'+
   '<label class="rfq-import-confirm"><input type="checkbox" id="rfq-import-confirm"> Potvrđujem izdavača, datum, naziv, parametre, cenu u EUR po komadu i označene redove prema originalnoj ponudi.</label><button type="button" id="rfq-import-apply" disabled>Dodaj potvrđene kartice i cene lokalno</button>';
  updateApply();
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
 async function importFile(file){
  if(busy)return;
  if(!ready){status('Katalog se još učitava.');return;}
  preview=null;el('rfq-import-preview').innerHTML='';
  const nurseryId=el('rfq-import-nursery').value,date=el('rfq-import-date').value,requestId=el('rfq-import-request').value;
  if(!nurseryId||!Core.validDate(date)||date>window.DemetraQuoteCore.localDate()){status('Prvo izaberi rasadnik i potvrđeni datum ponude.');el('rfq-import-file').value='';return;}
  const request=config.getHistory().find(h=>h.id===requestId);
  if(request&&!request.suppliers.some(n=>n.id===nurseryId)){status('Izabrani rasadnik nije primalac ovog evidentiranog zahteva.');el('rfq-import-file').value='';return;}
  const token=++generation;controller=new AbortController();setBusy(true);status('Čitam dokument…');
  try{
   const catalog=config.getCatalog();
   const result=await readDocument(file,request,status,controller.signal,{nurseryId,date,catalog});if(token!==generation)return;
   if(result.revision){preview={...result,meta:{date,nurseryId,requestId}};renderPreview();status(result.revision.decisions[0]?.firstOffer?'Pregled prve ponude je spreman. Ništa nije upisano.':'Poređenje je spremno. Ništa nije upisano.');return;}
   const existing=new Set(catalog.offers.filter(o=>o.sourceEvidence).map(o=>Core.sourceKey(o.sourceEvidence,o.nurseryId)));
   for(const r of result.rows){
    const key=Core.sourceKey({sourceSha256:result.hash,sheetIndex:r.sheetIndex,row:r.row},nurseryId);
    if(existing.has(key)){r.eligible=false;r.reason='Ovaj izvorni red je već unet.';}
    if(r.eligible){try{Core.makeBatch([r],catalog,{hash:result.hash,fileName:result.fileName,date,nurseryId,requestId})}catch(e){r.eligible=false;r.reason=e.message;}}
    const exact=catalog.plants.filter(p=>Core.norm(p.latinName)===Core.norm(r.name));
    r.existingPlantId=exact.length===1?exact[0].id:null;
    r.selected=false;
   }
   preview={...result,meta:{hash:result.hash,fileName:result.fileName,date,nurseryId,requestId,extension:result.extension}};renderPreview();status('Pregled je spreman. Proveri original i označi stavke. Ništa još nije upisano.');
  }catch(e){if(token===generation)status(e.name==='AbortError'?'Obrada je prekinuta.':e.message)}finally{if(token===generation){controller=null;setBusy(false);}}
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
 function onChange(e){
  const t=e.target;
  if(t.id==='rfq-import-file')void importFile(t.files[0]);
  else if(t.hasAttribute('data-import-select')){if(preview)preview.rows[Number(t.dataset.importSelect)].selected=t.checked;updateApply();}
  else if(t.id==='rfq-import-confirm')updateApply();
  else if(['rfq-import-nursery','rfq-import-date','rfq-import-request'].includes(t.id)){preview=null;el('rfq-import-preview').innerHTML='';el('rfq-import-file').value='';status('Podaci su promenjeni. Ponovo izaberi dokument za proveru.');}
 }
 async function onClick(e){
  const t=e.target.closest('button');if(!t)return;
  if(t.id==='rfq-import-export'&&!busy&&ready&&!storageError&&ledger.offers.length){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(ledger,null,2)],{type:'application/json'}));a.href=url;a.download='demetra-nabavka-uvozi.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);status('Paket je preuzet. Nije objavljen na GitHub-u.');return;}
  if(t.id==='rfq-import-cancel'){controller?.abort();return;}
  if(t.id!=='rfq-import-apply'||busy||!ready||!preview||preview.revision||!el('rfq-import-confirm')?.checked)return;
  setBusy(true);
  try{
   const batch=Core.makeBatch(preview.rows.filter(r=>r.selected),config.getCatalog(),preview.meta),result=commit(batch);
   preview=null;el('rfq-import-preview').innerHTML='';
   const saved='Sačuvano lokalno: '+result.plants.length+' novih kartica i '+result.offers.length+' cena. Istorija je očuvana.';
   status(saved+' Čuvam dodatnu kopiju…');
   try{await backupTransaction(ledger);backupWarning='';status(saved+' Rezervna kopija je automatski sačuvana.');}
   catch{backupWarning='Dodatna rezervna kopija nije ažurirana. Primarni lokalni unosi su sačuvani; pokušaj će se ponoviti pri sledećem otvaranju.';status(saved+' '+backupWarning);}
  }catch(err){status(err.message||'Upis nije uspeo; postojeći katalog nije izmenjen.');}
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
  finally{ready=true;if(host){status(storageError||backupWarning);updateApply();}}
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
