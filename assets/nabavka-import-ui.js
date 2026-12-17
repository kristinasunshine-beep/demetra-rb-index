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
async function readDocument(file,request,onProgress=()=>{},signal){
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
function create(config){
 let ledger=empty(),storageError='',preview=null,busy=false,controller=null,generation=0;
 try{const raw=localStorage.getItem(KEY);if(raw)ledger=JSON.parse(raw)}catch{storageError='Sačuvani lokalni uvozi nisu čitljivi. Izvezi rezervnu kopiju pre nove obrade.';}
 let host;
 const el=id=>host?.querySelector('#'+id);
 const status=m=>{if(el('rfq-import-status'))el('rfq-import-status').textContent=m;};
 function render(target){
  host=target;
  const catalog=config.getCatalog(),nurseries=catalog?.nurseries||[],history=config.getHistory();
  host.innerHTML='<h2>Uvezi ponudu rasadnika</h2><p>Dokument se obrađuje na ovom uređaju. Potvrđene stavke dodaju nove cene i kartice; raniji zapisi ostaju sačuvani. Lokalni uvozi nisu automatski objavljeni u zajedničkom katalogu.</p>'+
   '<div class="rfq-import-fields"><label>Rasadnik<select id="rfq-import-nursery"><option value="">Izaberi izdavača ponude</option>'+nurseries.map(n=>'<option value="'+escape(n.id)+'">'+escape(n.name)+'</option>').join('')+'</select></label><label>Datum na ponudi<input type="date" id="rfq-import-date" min="2025-01-01" max="'+window.DemetraQuoteCore.localDate()+'"></label><label>Vrsta dokumenta<select id="rfq-import-request"><option value="">Samostalna ponuda / cenovnik</option>'+history.map(h=>'<option value="'+escape(h.id)+'">Odgovor na '+escape(h.id)+'</option>').join('')+'</select></label></div>'+
   '<label class="rfq-file-label">Izaberi Excel ili PDF<input type="file" id="rfq-import-file" accept=".xlsx,.xls,.ods,.pdf"></label><button type="button" id="rfq-import-cancel" hidden>Prekini obradu</button><p id="rfq-import-status" role="status" aria-live="polite">'+escape(storageError)+'</p><div id="rfq-import-preview"></div>'+
   '<div class="rfq-actions"><button type="button" id="rfq-import-backup">Preuzmi lokalne uvoze / paket za objavu ↓</button><label class="rfq-file-label">Vrati rezervnu kopiju<input type="file" id="rfq-import-restore" accept=".json"></label></div><p><small>Paket sadrži samo lokalno dodate kartice i cene sa dokazima izvora. Za zajednički katalog paket se proverava i dodaje postojećim podacima; ovaj ekran nema GitHub pristupne podatke.</small></p>';
  host.addEventListener('change',onChange);host.addEventListener('click',onClick);
  if(preview){el('rfq-import-nursery').value=preview.meta.nurseryId;el('rfq-import-date').value=preview.meta.date;el('rfq-import-request').value=preview.meta.requestId;renderPreview();}
  setBusy(busy);
 }
 function setBusy(value){busy=value;if(!host)return;host.setAttribute('aria-busy',String(value));for(const id of ['rfq-import-file','rfq-import-nursery','rfq-import-date','rfq-import-request','rfq-import-restore'])if(el(id))el(id).disabled=value;el('rfq-import-cancel').hidden=!value;updateApply();}
 function updateApply(){if(el('rfq-import-apply'))el('rfq-import-apply').disabled=busy||!!storageError||!el('rfq-import-confirm')?.checked||!preview?.rows.some(r=>r.eligible&&r.selected);}
 function renderPreview(){
  if(!preview)return;
  el('rfq-import-preview').innerHTML='<h3>'+escape(preview.fileName)+'</h3><p>'+preview.rows.filter(r=>r.eligible).length+' validnih / '+preview.rows.length+' prepoznatih redova. Ručno označi stavke za unos.</p>'+(preview.warnings.length?'<p class="rfq-import-warning">'+escape(preview.warnings.join(' '))+'</p>':'')+
   '<div class="rfq-table-wrap"><table class="rfq-table"><thead><tr><th>Unesi</th><th>List / strana / red</th><th>Biljka i specifikacija</th><th>Cena EUR / kom</th><th>Provera</th></tr></thead><tbody>'+preview.rows.map((r,i)=>'<tr><td><input type="checkbox" aria-label="Unesi '+escape(r.name)+' red '+r.row+'" data-import-select="'+i+'" '+(r.selected?'checked ':'')+(r.eligible?'':'disabled')+'></td><td>'+escape(r.sheet)+' · '+r.row+(r.ocr?' · OCR':'')+'</td><td><strong>'+escape(r.name)+'</strong><small class="rfq-import-spec">'+escape(r.spec)+'</small></td><td>'+escape(r.price??'—')+'</td><td>'+escape(r.reason||'Proveri prema izvornom dokumentu')+'</td></tr>').join('')+'</tbody></table></div>'+
   '<label class="rfq-import-confirm"><input type="checkbox" id="rfq-import-confirm"> Potvrđujem izdavača, datum, naziv, parametre, cenu u EUR po komadu i označene redove prema originalnoj ponudi.</label><button type="button" id="rfq-import-apply" disabled>Dodaj potvrđene kartice i cene lokalno</button>';
  updateApply();
 }
 async function importFile(file){
  if(busy)return;
  preview=null;el('rfq-import-preview').innerHTML='';
  const nurseryId=el('rfq-import-nursery').value,date=el('rfq-import-date').value,requestId=el('rfq-import-request').value;
  if(!nurseryId||!Core.validDate(date)||date>window.DemetraQuoteCore.localDate()){status('Prvo izaberi rasadnik i potvrđeni datum ponude.');el('rfq-import-file').value='';return;}
  const request=config.getHistory().find(h=>h.id===requestId);
  if(request&&!request.suppliers.some(n=>n.id===nurseryId)){status('Izabrani rasadnik nije primalac ovog evidentiranog zahteva.');el('rfq-import-file').value='';return;}
  const token=++generation;controller=new AbortController();setBusy(true);status('Čitam dokument…');
  try{
   const result=await readDocument(file,request,status,controller.signal);if(token!==generation)return;
   const catalog=config.getCatalog(),existing=new Set(catalog.offers.filter(o=>o.sourceEvidence).map(o=>Core.sourceKey(o.sourceEvidence,o.nurseryId)));
   for(const r of result.rows){
    const key=Core.sourceKey({sourceSha256:result.hash,sheetIndex:r.sheetIndex,row:r.row},nurseryId);
    if(existing.has(key)){r.eligible=false;r.reason='Ovaj izvorni red je već unet.';}
    if(r.eligible){try{Core.makeBatch([r],catalog,{hash:result.hash,fileName:result.fileName,date,nurseryId,requestId})}catch(e){r.eligible=false;r.reason=e.message;}}
    r.selected=false;
   }
   preview={...result,meta:{hash:result.hash,fileName:result.fileName,date,nurseryId,requestId,extension:result.extension}};renderPreview();status('Pregled je spreman. Proveri original i označi stavke. Ništa još nije upisano.');
  }catch(e){if(token===generation)status(e.name==='AbortError'?'Obrada je prekinuta.':e.message)}finally{if(token===generation){controller=null;setBusy(false);}}
 }
 function commit(batch){
  if(storageError)throw Error(storageError);
  const clean=Core.validateBatch(batch,config.getCatalog());if(!clean.offers.length)return clean;
  const next={...empty(),plants:[...ledger.plants,...clean.plants],offers:[...ledger.offers,...clean.offers]};
  const serialized=JSON.stringify(next);if(serialized.length>4*1024*1024)throw Error('Lokalni prostor je popunjen. Sačuvaj paket za objavu; ništa novo nije upisano.');
  const previous=localStorage.getItem(KEY);
  try{localStorage.setItem(KEY,serialized)}catch{throw Error('Nema dovoljno lokalnog prostora ili je čuvanje blokirano. Ništa nije dodato; preuzmi rezervnu kopiju.');}
  try{config.applyBatch(clean)}catch(e){if(previous===null)localStorage.removeItem(KEY);else localStorage.setItem(KEY,previous);throw e;}
  ledger=next;return clean;
 }
 async function restore(file){
  if(busy||!file)return;if(file.size>5*1024*1024){status('Rezervna kopija prelazi 5 MB.');return;}
  preview=null;host.restoreBatch=null;el('rfq-import-preview').innerHTML='';setBusy(true);try{
   const batch=JSON.parse(await file.text()),clean=Core.validateBatch(batch,config.getCatalog());
   if(!clean.offers.length){status('Svi zapisi su već u katalogu.');return;}
   // A backup still needs explicit review; never silently write uploaded JSON.
   preview=null;el('rfq-import-preview').innerHTML='<h3>Rezervna kopija</h3><p>'+clean.plants.length+' novih kartica i '+clean.offers.length+' novih cena.</p><div class="rfq-table-wrap"><table class="rfq-table"><thead><tr><th>Biljka</th><th>Cena EUR</th><th>Datum / izvor</th></tr></thead><tbody>'+clean.offers.map(o=>'<tr><td>'+escape([...config.getCatalog().plants,...clean.plants].find(p=>p.id===o.plantId)?.latinName)+'</td><td>'+o.price+'</td><td>'+escape(o.sourceDate+' / '+o.sourceFile)+'</td></tr>').join('')+'</tbody></table></div><label><input type="checkbox" id="rfq-restore-confirm"> Potvrđujem vraćanje ovih zapisa bez promene postojeće istorije.</label><button type="button" id="rfq-restore-apply" disabled>Dodaj zapise iz rezervne kopije</button>';
   host.restoreBatch=clean;status('Pregledaj rezervnu kopiju pre upisa.');
  }catch(e){status(e.message)}finally{setBusy(false);}
 }
 function downloadLedger(){const url=URL.createObjectURL(new Blob([JSON.stringify(ledger,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='demetra-nabavka-uvozi-'+window.DemetraQuoteCore.localDate()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);status('Preuzet paket lokalnih unosa. Originalni Excel/PDF čuvaj odvojeno.');}
 function onChange(e){
  const t=e.target;
  if(t.id==='rfq-import-file')void importFile(t.files[0]);
  else if(t.id==='rfq-import-restore')void restore(t.files[0]);
  else if(t.hasAttribute('data-import-select')){if(preview)preview.rows[Number(t.dataset.importSelect)].selected=t.checked;updateApply();}
  else if(t.id==='rfq-import-confirm')updateApply();
  else if(t.id==='rfq-restore-confirm')el('rfq-restore-apply').disabled=!t.checked;
  else if(['rfq-import-nursery','rfq-import-date','rfq-import-request'].includes(t.id)){preview=null;el('rfq-import-preview').innerHTML='';el('rfq-import-file').value='';status('Podaci su promenjeni. Ponovo izaberi dokument za proveru.');}
 }
 function onClick(e){
  const t=e.target.closest('button');if(!t)return;
  if(t.id==='rfq-import-cancel'){controller?.abort();return;}
  if(t.id==='rfq-import-backup'){downloadLedger();return;}
  if(t.id==='rfq-restore-apply'&&el('rfq-restore-confirm')?.checked){try{const result=commit(host.restoreBatch);el('rfq-import-preview').innerHTML='';status('Dodato lokalno: '+result.plants.length+' kartica i '+result.offers.length+' cena.')}catch(err){status(err.message)}return;}
  if(t.id!=='rfq-import-apply'||busy||!preview||!el('rfq-import-confirm')?.checked)return;
  try{const batch=Core.makeBatch(preview.rows.filter(r=>r.selected),config.getCatalog(),preview.meta),result=commit(batch);preview=null;el('rfq-import-preview').innerHTML='';status('Sačuvano lokalno: '+result.plants.length+' novih kartica i '+result.offers.length+' cena. Istorija je očuvana. Preuzmi paket za rezervnu kopiju ili zajedničku objavu.');}catch(err){status(err.message||'Upis nije uspeo; postojeći katalog nije izmenjen.');}
 }
 function restoreCatalog(catalog){
  if(storageError)return catalog;
  try{return Core.mergeCatalog(catalog,ledger)}catch(e){storageError='Lokalni uvozi nisu učitani: '+e.message+' Sačuvani podaci su zadržani za proveru.';return catalog;}
 }
 return {render,restoreCatalog};
}
window.DemetraRfqDocuments={readDocument};
window.DemetraRfqImportUI={create};
})();
