(function(){
'use strict';
// The operator token lives only in this tab's memory. Never send credentials to a configurable URL.
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const path='/api/central/';
const local=()=>location.protocol==='http:'&&['127.0.0.1','localhost'].includes(location.hostname);
const statuses={prepared:'Pripremljen',sending:'Ishod slanja proveriti',uncertain:'Ishod slanja nepoznat',accepted:'Graph prihvatio (nije dokaz isporuke)',confirmed:'Potvrđeno','partially-confirmed':'Delimično potvrđeno','review-required':'Za pregled'};
const statusText=v=>statuses[v]||v;
const messages={unauthorized:'Operaterski token nije ispravan.',central_not_configured:'Centralni registar nije konfigurisan na računaru.',graph_not_activated:'Microsoft Graph nije aktiviran.',sending_not_activated:'Slanje nije autorizovano.',recipient_not_allowed:'Najmanje jedan primalac nije na dozvoljenoj listi servisa.',invalid_item:'Stavka ili količina nije validna.',confirmed_date_conflict:'Datum je već potvrđen za ovaj dokument.',unsupported_excel_layout:'Excel obrazac nije jednoznačno prepoznat.',invalid_reviewed_rows:'Izabrani redovi nisu validni.'};
const errorText=e=>messages[e.code]||e.message||'Operacija nije uspela.';
function bytes(b64){return Uint8Array.from(atob(b64),c=>c.charCodeAt(0));}
async function verifiedBytes(rec){
 const data=bytes(rec.contentBytes),sum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',data))].map(x=>x.toString(16).padStart(2,'0')).join('');
 if(sum!==rec.sha256)throw Error('Kontrolni otisak dokumenta se ne poklapa.');
 return data;
}
function download(data,name,type){
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function create(config){
 let host,token='',server=null,requests=[],inbox=[],batch=null,review=null,busy=false,timer=null,connected=false,notice='',generation=0;
 const element=id=>host?.querySelector('#'+id);
 const display=m=>{notice=m;if(element('central-notice'))element('central-notice').textContent=m;};
 const signalChange=()=>config.onStatus?.(Boolean(connected&&server?.live&&server?.sendEnabled));
 const get=async(endpoint,input,ownToken=token)=>{
  if(!local()||!ownToken)throw Error('Centralni servis mora biti otvoren na ovom računaru.');
  const response=await fetch(path+endpoint,{method:input===undefined?'GET':'POST',headers:{Authorization:'Bearer '+ownToken,...(input===undefined?{}:{'Content-Type':'application/json'})},...(input===undefined?{}:{body:JSON.stringify(input)}),redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(input===undefined?30000:600000)});
  let data;try{data=await response.json();}catch{throw Error('Centralni servis nije dostupan na ovoj adresi.');}
  if(!response.ok){const e=Error(messages[data.error]||'Serverska operacija nije uspela ('+response.status+').');e.code=data.error;throw e;}
  return data;
 };
 async function sync(){
  const [s,r,a,c]=await Promise.all([get('status'),get('requests'),get('inbox'),get('catalog')]);
  if(!token)return;
  server=s;requests=r.requests;inbox=a.attachments;batch=c.batch;
  signalChange();
  if(batch.offers.length)await config.syncBatch(batch);
 }
 function render(target){
  host=target||host;if(!host)return;
  if(!local()){
   host.innerHTML='<h2>Centralna nabavka</h2><p>Automatska poslovna pošta koristi autorizovani lokalni servis. Javni INDEX ne sadrži pristupne podatke i ne može pokrenuti slanje. Lokalni uvoz i Excel zahtev dostupni su iznad.</p>';
   return;
  }
  host.innerHTML='<h2>Centralna nabavka</h2>'+
   (connected?'<p><strong>'+esc(server?.live?(server.sendEnabled?'Graph aktiviran · slanje omogućeno':'Graph aktiviran · slanje isključeno'):'Testni režim · bez Microsoft poziva')+'</strong> · '+esc(server?.confirmed||0)+' potvrđenih cena u centralnom registru.</p>'+
    (server?.lastPoll?'<p>Poslednja provera: '+esc(server.lastPoll.at)+(server.lastPoll.error?' · Provera nije uspela.':server.lastPoll.partial?' · Delimična provera.':' · Novi dokumenti: '+esc(server.lastPoll.added))+'</p>':'')+
    '<div class="rfq-actions"><button type="button" data-central="prepare">Pripremi centralni zahtev</button><button type="button" data-central="refresh">Sinhronizuj</button><button type="button" data-central="poll" '+(server?.live?'':'disabled')+'>Proveri odgovore</button><button type="button" data-central="export" '+(batch?.offers.length?'':'disabled')+'>Izvezi potvrđene podatke ↓</button><button type="button" data-central="disconnect">Odjavi servis</button></div>'+
    '<h3>Centralni zahtevi</h3>'+(!requests.length?'<p>Nema centralnih zahteva.</p>':'')+
    requests.map(r=>'<article class="rfq-history"><strong>'+esc(r.id)+'</strong><p>'+r.items.length+' stavki</p><ul>'+r.recipients.map(n=>'<li>'+esc(n.email)+' · '+esc(statusText(n.status))+'</li>').join('')+'</ul><div class="rfq-actions"><button type="button" data-central-workbook="'+esc(r.id)+'">Preuzmi Excel ↓</button></div>'+
     (server?.sendEnabled&&r.recipients.some(n=>n.status==='prepared')?'<label class="rfq-import-confirm"><input type="checkbox" data-central-approve="'+esc(r.id)+'"> Potvrđujem navedene primaoce i slanje pojedinačnih zahteva sa office@demetrarb.com.</label><button type="button" data-central-send="'+esc(r.id)+'" disabled>Pošalji potvrđeni zahtev</button>':'')+'</article>').join('')+
    '<h3>Primljeni dokumenti</h3>'+(!inbox.length?'<p>Nema evidentiranih odgovora.</p>':'')+
    inbox.map(a=>'<article class="rfq-history"><strong>'+esc(a.name)+'</strong><p>'+esc(a.requestId||'Samostalna ponuda')+' · '+esc(config.nurseryName(a.nurseryId))+' · '+esc(statusText(a.status))+'</p><div class="rfq-actions"><button type="button" data-central-original="'+esc(a.id)+'">Preuzmi original ↓</button>'+'<button type="button" data-central-review="'+esc(a.id)+'">Pregledaj obradu</button>'+'</div></article>').join('')+
    '<div id="central-review"></div>'
   :'<p>Otvori servis na ovom računaru. Operaterski token se ne čuva u pregledaču i ne šalje GitHub-u.</p><label>Operaterski token <input type="password" id="central-token" autocomplete="off" spellcheck="false"></label> <button type="button" data-central="connect">Poveži servis</button>')+
   '<p id="central-notice" role="status" aria-live="polite">'+esc(notice)+'</p>';
  host.onclick=onClick;host.onchange=onChange;
  renderReview();
  signalChange();
  if(busy)host.querySelectorAll('button,input').forEach(x=>x.disabled=true);
 }
 function renderReview(){
  const target=element('central-review');if(!target||!review)return;
  const a=review.attachment, rows=review.rows;
  const auto=a.processedVersion>0;const canConfirm=rows.some(r=>r.eligible);
  const status={'recorded-private':'Automatski evidentirano (privatno)','already-recorded':'Već evidentirano',unchanged:'Nepromenjeno / bez novog zapisa',absent:'Nije navedeno u novoj verziji',unavailable:'Označeno kao nedostupno',exception:'Izuzetak za proveru'};
  const card=r=>r.existingPlantId?'<br><a href="#plant='+encodeURIComponent(r.existingPlantId)+'">Otvori karticu</a>':'';
  target.innerHTML='<h3>Pregled: '+esc(a.name)+'</h3><p>'+esc(a.preview?.warnings?.join(' ')||'')+'</p>'+
   '<p>'+(auto?'Automatska obrada privatnog registra. '+esc(a.preview?.dateInfo?.dateOrigin==='receipt_date'?'Datum prijema (datum izdavanja nije naveden).':''):'')+'</p>'+
   '<label>Datum izvora <input type="date" id="central-date" min="2025-01-01" max="'+esc(window.DemetraQuoteCore.localDate())+'" value="'+esc(review.date||a.confirmedDate||'')+'" '+(a.confirmedDate?'readonly':'')+'></label>'+
   (rows.length?'<div class="rfq-table-wrap"><table class="rfq-table"><thead><tr><th>Unesi</th><th>Izvor</th><th>Biljka / specifikacija</th><th>EUR / kom</th><th>Provera</th></tr></thead><tbody>'+
    rows.map((r,i)=>'<tr><td>'+(auto&&!r.eligible?'—':'<input type="checkbox" data-central-row="'+i+'" aria-label="Potvrdi red '+esc(r.row)+'" '+(r.selected?'checked ':'')+(r.eligible?'':'disabled')+'>')+'</td><td>'+esc(r.sheet)+' · '+esc(r.row)+'</td><td><strong>'+esc(r.name)+'</strong><small>'+esc(r.spec)+'</small></td><td>'+esc(r.price??'—')+'</td><td>'+esc(status[r.processingStatus]||'Za proveru')+(r.classification==='new-alternative'?' · Nova alternativa':r.alternativeFor?' · Alternativa '+esc(r.alternativeFor):'')+(r.reason?'<br>'+esc(r.reason):'')+card(r)+'</td></tr>').join('')+'</tbody></table></div>'+
    (canConfirm?'<label class="rfq-import-confirm"><input type="checkbox" id="central-confirmed"> Potvrđujem samo izabrane izuzetke prema originalu.</label><button type="button" data-central="confirm" disabled>Sačuvaj izuzetke</button>':'')
   :'<p>Dokument nije dovoljno čitljiv ili jednoznačan. Izvor je arhiviran; izuzetak je za proveru, bez ponovnog učitavanja.</p>')+
   '<div class="rfq-actions"><button type="button" data-central="close-review">Zatvori pregled</button></div>';
 }
 function onChange(e){
  const t=e.target;
  if(t.hasAttribute('data-central-approve'))host.querySelectorAll('[data-central-send]').forEach(b=>{if(b.dataset.centralSend===t.dataset.centralApprove)b.disabled=!t.checked;});
  if(!review)return;
  if(t.id==='central-date')review.date=t.value;
  if(t.hasAttribute('data-central-row'))review.rows[Number(t.dataset.centralRow)].selected=t.checked;
  const btn=host.querySelector('[data-central="confirm"]');
  if(btn)btn.disabled=!element('central-confirmed')?.checked||!window.DemetraRfqImport.validDate(review.date)||!review.rows.some(r=>r.eligible&&r.selected);
 }
 async function withAction(task){
  if(busy)return;
  busy=true;
  // Preserve the DOM and password value until the action has read the already captured input.
  host?.querySelectorAll('button,input').forEach(x=>x.disabled=true);
  try{await task();}
  catch(e){display(errorText(e));if(e.code==='unauthorized'){token='';connected=false;server=null;requests=[];inbox=[];batch=null;review=null;clearInterval(timer);timer=null;signalChange();}}
  finally{busy=false;render();}
 }
 async function connect(password){
  if(!password||password.length<32)throw Error('Unesi operaterski token od najmanje 32 znaka.');
  const health=await fetch('/health',{cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)}).then(r=>r.ok?r.json():null).catch(()=>null);
  if(health?.service!=='demetra-graph'||health.localUi!==true)throw Error('Ovaj INDEX nije pokrenut iz lokalnog Graph servisa.');
  token=password;try{await sync();connected=true;signalChange();}catch(e){token='';server=null;requests=[];inbox=[];batch=null;throw e;}
  display('Povezano. Potvrđene cene se sinhronizuju dok je operater prijavljen.');
  clearInterval(timer);const version=++generation;
  timer=setInterval(async()=>{if(!connected||busy||review||version!==generation||document.hidden)return;await withAction(async()=>{await sync();display('Centralni registar je sinhronizovan.');});},45000);
 }
 function disconnect(){
  ++generation;clearInterval(timer);timer=null;token='';connected=false;server=null;requests=[];inbox=[];batch=null;review=null;display('Veza sa servisom je zatvorena.');signalChange();render();
 }
 async function prepare(){
  if(!connected)return;
  return withAction(async()=>{
   const payload=config.getRequest();
   if(!payload.items.length||!payload.recipients.length)throw Error('Dodaj stavke i izaberi najmanje jedan rasadnik.');
   if(payload.recipients.some(r=>!r.email))throw Error('Nedostaje potvrđena adresa izabranog rasadnika.');
   const r=await get('requests',payload);
   display('Pripremljen '+r.id+'. Ništa nije poslato. Proveri primaoce i potvrdi slanje kada je omogućeno.');
   await sync();
  });
 }
 async function openReview(id){
  const a=await get('attachments/'+encodeURIComponent(id)),data=await verifiedBytes(a);
  let rows=a.preview?.rows||[],pdf=false;
  if(!a.processedVersion&&/\.pdf$/i.test(a.name)&&!['pdf-native','pdf-revision'].includes(a.preview?.mode)){
   pdf=true;
   try{const result=await window.DemetraRfqDocuments.readDocument(new File([data],a.name,{type:'application/pdf'}),null,display);if(result.hash!==a.sha256)throw Error('Različit otisak PDF-a.');rows=result.rows;}
   catch(e){a.preview={...a.preview,warnings:[errorText(e)]};rows=[];}
  }
  const catalog=config.getCatalog(),known=new Set(catalog.offers.filter(o=>o.sourceEvidence).map(o=>window.DemetraRfqImport.sourceKey(o.sourceEvidence,o.nurseryId)));
  review={attachment:a,pdf,date:a.confirmedDate||'',rows:rows.map(r=>{
   const key=window.DemetraRfqImport.sourceKey({sourceSha256:a.sha256,sheetIndex:r.sheetIndex,row:r.row},a.nurseryId),already=known.has(key)||a.confirmedRows?.includes(r.sheetIndex+':'+r.row);
   return {...r,eligible:r.eligible&&!already&&(!a.processedVersion||r.processingStatus==='exception'),reason:already?'Već potvrđeno':r.reason,selected:false};
  })};display(a.processedVersion?'Pregled automatski obrađenog dokumenta.':'Pregled dokumenta je spreman; ništa nije upisano.');
 }
 async function onClick(e){
  const b=e.target.closest('button');if(!b||busy)return;
  const op=b.dataset.central;
  if(op==='connect'){const password=element('central-token').value;element('central-token').value='';return withAction(()=>connect(password));}
  if(op==='disconnect')return disconnect();
  if(op==='prepare')return prepare();
  if(op==='close-review'){review=null;render();return;}
  if(!connected)return;
  if(op==='refresh')return withAction(async()=>{await sync();display('Sinhronizovano.');});
  if(op==='poll')return withAction(async()=>{const out=await get('poll',{});await sync();display('Novi dokumenti: '+out.added+(out.partial?' · Deo pošte zahteva dodatnu proveru.':'.'));});
  if(op==='export'){download(JSON.stringify(batch,null,2),'demetra-nabavka-potvrdjeno.json','application/json');return;}
  if(b.hasAttribute('data-central-workbook'))return withAction(async()=>{const doc=await get('requests/'+encodeURIComponent(b.dataset.centralWorkbook)+'/workbook');download(await verifiedBytes(doc),doc.name,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');});
  if(b.hasAttribute('data-central-original'))return withAction(async()=>{const doc=await get('attachments/'+encodeURIComponent(b.dataset.centralOriginal));download(await verifiedBytes(doc),doc.name,'application/octet-stream');});
  if(b.hasAttribute('data-central-review'))return withAction(()=>openReview(b.dataset.centralReview));
  if(b.hasAttribute('data-central-send')){
   const r=requests.find(x=>x.id===b.dataset.centralSend),approved=[...host.querySelectorAll('[data-central-approve]')].some(x=>x.dataset.centralApprove===r?.id&&x.checked);
   if(!r||!approved||!server?.sendEnabled)return;
   return withAction(async()=>{try{await get('requests/'+encodeURIComponent(r.id)+'/send',{approve:true,recipientEmails:r.recipients.map(n=>n.email)});}catch(e){display('Slanje nije potvrđeno. Proveri evidenciju pre ponovnog pokušaja. '+errorText(e));try{await sync()}catch{}return;}await sync();display('Zahtev obrađen. Status svakog primaoca je u evidenciji; prihvatanje nije dokaz isporuke.');});
  }
  if(op==='confirm'&&review&&element('central-confirmed')?.checked){
   const a=review.attachment,selected=review.rows.filter(r=>r.selected&&r.eligible),date=review.date,pdf=review.pdf;
   if(!selected.length||!window.DemetraRfqImport.validDate(date))return;
   return withAction(async()=>{
    const payload={approve:true,date};
    if(pdf){payload.batch=window.DemetraRfqImport.makeBatch(selected,config.getCatalog(),{hash:a.sha256,fileName:a.name,date,nurseryId:a.nurseryId,requestId:a.requestId||''});payload.complete=review.rows.every(r=>r.eligible?r.selected:r.reason==='Već potvrđeno');}
    else payload.rows=selected.map(r=>r.sheetIndex+':'+r.row);
    const result=await get('attachments/'+encodeURIComponent(a.id)+'/confirm',payload);
    review=null;await sync();display(result.alreadyConfirmed?'Dokument je već potvrđen.':'Centralno sačuvano: '+result.added.offers+' cena. INDEX je sinhronizovan.');
   });
  }
 }
 return {render,prepare,isConnected:()=>connected};
}
window.DemetraCentralUI={create};
})();
