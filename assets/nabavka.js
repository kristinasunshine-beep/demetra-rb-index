(function(){
'use strict';
const Core=window.DemetraQuoteCore;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const KEY='demetra-rb-index:nabavka:v1';
const emailOk=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
function create(config){
 const root=document.getElementById('procurement-view'),nav=document.getElementById('open-procurement'),main=document.getElementById('main');
 let saved={items:[],selected:[],contacts:{},history:[]},opened=false,busy=false;
 try{const x=JSON.parse(localStorage.getItem(KEY)||'null');if(x&&Array.isArray(x.items)&&Array.isArray(x.selected)&&Array.isArray(x.history)){saved={...saved,...x,items:x.items.map(Core.normalizeItem)}}}catch{}
 const persist=()=>{try{localStorage.setItem(KEY,JSON.stringify(saved));return true}catch{return false}};
 const suppliers=()=>config.getCatalog()?.nurseries||[];
 const asset=n=>window.DemetraQuoteAssets?.[n]||new URL('./assets/'+n,document.baseURI).href;
 const chosen=()=>suppliers().filter(n=>saved.selected.includes(n.id));
 const importer=window.DemetraRfqImportUI.create({getCatalog:config.getCatalog,getHistory:()=>saved.history,applyBatch:config.applyBatch});
 const contact=n=>String(Object.hasOwn(saved.contacts,n.id)?saved.contacts[n.id]:n.contact||'').trim();
 const contactProof=n=>{const v=n.contactVerification;if(!v)return '';const manual=Object.hasOwn(saved.contacts,n.id)&&saved.contacts[n.id]!==n.contact;return '<small class="rfq-contact-proof">'+(manual?'Ručno unet kontakt. ':v.status==='verified_public_source'?'Adresa objavljena u službenom izvoru. ':'Kontakt nije potvrđen. ')+esc(v.note||'')+' '+(v.sourceUrls?.[0]?'<a href="'+esc(v.sourceUrls[0])+'" target="_blank" rel="noopener noreferrer">Izvor provere ↗</a>':'')+'</small>';};
 const central=window.DemetraCentralUI.create({
  getCatalog:config.getCatalog,
  syncBatch:batch=>importer.syncBatch(batch),
  nurseryName:id=>suppliers().find(n=>n.id===id)?.name||id,
  getRequest:()=>({items:saved.items.map(x=>{const i=Core.normalizeItem(x);return {offerId:i.offerId,plantId:i.plantId,latinName:i.latinName,parameters:i.parameters,quantity:i.quantity};}),recipients:chosen().map(n=>({nurseryId:n.id,email:emailOk(contact(n))?contact(n):''}))}),
  onStatus:enabled=>{const b=root.querySelector('#rfq-send');if(b){b.disabled=!enabled;b.hidden=!enabled;b.textContent=enabled?'Pripremi zahtev za slanje ↗':'Pošalji zahtev za ponudu ↗';}const info=root.querySelector('.rfq-notice');if(info)info.textContent=enabled?'Centralni servis je aktivan. Zahtev se šalje tek nakon potvrde konkretnih primalaca.':'Posle pripreme zahteva možeš da preuzmeš poruku za Outlook sa Excel prilogom. Poruke se ne šalju automatski.';}
 });
 const status=m=>{const e=root.querySelector('#rfq-status');if(e)e.textContent=m;};
 function render(){
 const all=suppliers();
 root.innerHTML='<div class="quote-titlebar"><div><p class="recommend-eyebrow">04 / ZAHTEV ZA PONUDU</p><h1 id="procurement-heading" tabindex="-1"><span>NABAVKA.</span></h1></div><button type="button" class="quote-download" data-rfq="import">Uvezi ponudu rasadnika ↓</button></div>'+
 '<section class="quote-letterhead"><div class="quote-logos"><img class="quote-company-logo" src="'+esc(asset('demetra-memorandum-logo.png'))+'" alt="DEMETRA RB"><img class="quote-standards" src="'+esc(asset('demetra-memorandum-standardi.jpg'))+'" alt="Standardi"></div><div class="quote-company"><p>office@demetrarb.com<br>demetrarb.com/BG/<br>+381 11 3112798</p><p>Zarija Vujoševića 80<br>11070 Novi Beograd</p></div></section>'+
 '<p class="rfq-notice">Posle pripreme zahteva možeš da preuzmeš poruku za Outlook sa Excel prilogom. Poruke se ne šalju automatski.</p>'+
 '<div class="rfq-actions"><button type="button" data-rfq="copy">Preuzmi stavke iz Kreiraj ponudu</button><button type="button" data-rfq="search">Pronađi biljku ↗</button><button type="button" data-rfq="export">Pripremi Excel zahtev ↓</button><button type="button" id="rfq-send" disabled hidden>Pripremi zahtev za slanje ↗</button></div>'+
 '<h2>Stavke za nabavku</h2><div class="rfq-table-wrap"><table class="rfq-table"><thead><tr><th>Br.</th><th>Biljka i parametri</th><th>Količina</th><th></th></tr></thead><tbody>'+
 saved.items.map((x,i)=>'<tr><td>'+String(i+1).padStart(2,'0')+'</td><td><strong>'+esc(x.latinName)+'</strong><small>'+esc(x.parameters.map(p=>p.join(': ')).join(' · '))+'</small></td><td><input aria-label="Količina '+esc(x.latinName)+'" inputmode="decimal" data-rfq-qty="'+i+'" value="'+esc(x.quantity)+'"></td><td><button type="button" data-rfq-remove="'+i+'" aria-label="Ukloni stavku">×</button></td></tr>').join('')+
 '</tbody></table></div>'+(!saved.items.length?'<p>Nema stavki. Dodaj iz kartice biljke ili prekopiraj postojeću ponudu.</p>':'')+
 '<details class="rfq-suppliers"><summary>Izaberi rasadnike — '+chosen().length+' / '+all.length+'</summary><div class="rfq-actions"><button type="button" data-rfq="all">Izaberi sve</button><button type="button" data-rfq="none">Poništi izbor</button></div>'+
 all.map(n=>'<div class="rfq-supplier"><label><input type="checkbox" data-rfq-supplier="'+esc(n.id)+'" '+(saved.selected.includes(n.id)?'checked':'')+'> <strong>'+esc(n.name)+'</strong> <small>'+esc(n.country)+'</small></label><input type="email" aria-label="Potvrđena email adresa za '+esc(n.name)+'" placeholder="Potvrđena email adresa" data-rfq-contact="'+esc(n.id)+'" value="'+esc(contact(n))+'">'+contactProof(n)+'</div>').join('')+
 '</details><p id="rfq-status" role="status"></p>'+(saved.history.length?'<h2>Evidencija zahteva</h2>':'')+'<div id="rfq-history">'+saved.history.map(h=>'<article class="rfq-history"><strong>'+esc(h.id)+'</strong> · '+esc(String(h.date).split('-').reverse().join('.')+'.')+'<p><small>Pripremljen · nije poslat preko INDEX-a</small></p>'+drafts(h)+'</article>').join('')+'</div>';
 root.insertAdjacentHTML('beforeend','<section class="rfq-import" id="rfq-import-host"></section><section class="rfq-import" id="rfq-central-host"></section>');
 importer.render(root.querySelector('#rfq-import-host'));
 central.render(root.querySelector('#rfq-central-host'));
 }
 function hide(){opened=false;root.hidden=true;nav.setAttribute('aria-expanded','false')}
 function open(){opened=true;config.onOpen?.();root.hidden=false;main.hidden=true;document.body.dataset.view='procurement';nav.setAttribute('aria-expanded','true');document.title='Nabavka · demetra rb index';if(location.hash!=='#nabavka')history.pushState({demetraNav:true},'','#nabavka');render();root.querySelector('h1').focus({preventScroll:true});window.scrollTo(0,0)}
 function add(item){if(!item)return false;const x=Core.normalizeItem({...item,sourcePrice:null,price:'',priceEdited:true,details:[],note:'',nursery:'',nurseryId:'',country:''});if(saved.items.some(v=>v.offerId===x.offerId))return false;saved.items.push(x);persist();if(opened)render();return true}
 function download(bytes,name){
  const blob=bytes instanceof Blob?bytes:new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 }
 // Only the last workbook stays in memory. Older requests use the saved snapshot, never the current cart.
 let lastExport;
 async function workbook(items,id){
  const [Zip,response]=await Promise.all([config.loadZip(),fetch(asset('moja-ponuda-template.xlsx'),{cache:'no-store'})]);
  if(!response.ok)throw Error('Excel predložak nije dostupan.');
  return Core.buildRfqXlsx(await response.arrayBuffer(),items,id,Zip);
 }
 function drafts(h){
  const recipients=h.suppliers.filter(n=>emailOk(n.email));
  const missing=h.suppliers.filter(n=>!emailOk(n.email)).map(n=>n.name);
  const note=missing.length?'<p>Bez mejl adrese · '+esc(missing.join(', '))+'</p>':'';
  if(!recipients.length)return note;
  return note+'<div class="rfq-drafts">'+recipients.map(n=>{
   const attrs=' type="button" data-rfq-draft="'+esc(h.id)+'" data-rfq-recipient="'+esc(n.id)+'"';
   return '<div><span><strong>'+esc(n.name)+'</strong><small>'+esc(n.email)+'</small></span>'+
    '<button'+attrs+' data-eml>Preuzmi za Outlook sa Excelom ↓</button>'+
    '<button'+attrs+'>Otvori mejl bez priloga ↗</button></div>';
  }).join('')+'<p role="status"></p></div>';
 }
 async function openDraft(button){
  const h=saved.history.find(x=>x.id===button.dataset.rfqDraft),n=h?.suppliers.find(x=>x.id===button.dataset.rfqRecipient);
  const note=button.closest('.rfq-drafts').querySelector('[role=status]');
  if(!n||!emailOk(n.email)||button.disabled)return;
  button.disabled=true;
  try{
   const {subject,body}=window.DemetraRfqDraft.message({id:h.id,email:n.email});
   if(!button.hasAttribute('data-eml')){
    location.href='mailto:'+encodeURIComponent(n.email)+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
    note.textContent='Ručno priloži '+h.id+'.xlsx i proveri adresu pošiljaoca.';return;
   }
   note.textContent='Pripremam poruku sa prilogom…';
   const bytes=lastExport?.id===h.id?lastExport.bytes:await workbook(h.items,h.id);
   const blob=window.DemetraRfqDraft.build({id:h.id,email:n.email,bytes});
   download(blob,h.id+'-'+n.id+'.eml');
   note.textContent='Otvori .eml u Outlooku i proveri pošiljaoca, primaoca i prilog. Poruka nije poslata.';
  }catch(err){note.textContent=err.message||'Poruka nije pripremljena.';}
  finally{button.disabled=false;}
 }
 async function prepare(){
 if(busy)return; if(!saved.items.length){status('Dodaj biljke.');return} if(!chosen().length){status('Izaberi najmanje jedan rasadnik.');return}
 busy=true;status('Pripremam Excel…');
 try{
 const id='RFQ-'+Core.localDate().replace(/-/g,'')+'-'+crypto.randomUUID().slice(0,8).toUpperCase();
 const items=saved.items.map(x=>Core.normalizeItem(x));const recipients=chosen().map(n=>({id:n.id,name:n.name,email:emailOk(contact(n))?contact(n):''}));
 const bytes=await workbook(items,id);lastExport={id,bytes};
 saved.history.unshift({id,date:Core.localDate(),suppliers:recipients,items:items.map(x=>({offerId:x.offerId,plantId:x.plantId,latinName:x.latinName,parameters:x.parameters,quantity:x.quantity})),status:'prepared'});const stored=persist();download(bytes,id+'.xlsx');render();status('Excel je pripremljen. Nije poslat. '+recipients.filter(n=>!n.email).length+' primalaca bez potvrđene email adrese.'+(stored?'':' Evidencija nije sačuvana u pregledaču.'));
 }catch(e){status(e.message||'Priprema nije uspela.')}finally{busy=false}
 }
 root.addEventListener('input',e=>{const t=e.target;if(t.hasAttribute('data-rfq-qty'))saved.items[Number(t.dataset.rfqQty)].quantity=t.value;else if(t.hasAttribute('data-rfq-contact'))saved.contacts[t.dataset.rfqContact]=t.value;else return;persist()});
 root.addEventListener('change',e=>{const t=e.target;if(!t.hasAttribute('data-rfq-supplier'))return;const set=new Set(saved.selected);t.checked?set.add(t.dataset.rfqSupplier):set.delete(t.dataset.rfqSupplier);saved.selected=[...set];persist();root.querySelector('.rfq-suppliers summary').textContent='Izaberi rasadnike — '+chosen().length+' / '+suppliers().length});
 root.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.id==='rfq-send'){void central.prepare();return;}
 if(b.hasAttribute('data-rfq-draft')){void openDraft(b);return;}
 if(b.dataset.rfq==='import'){
  const target=root.querySelector('#rfq-import-title');
  target.focus({preventScroll:true});target.scrollIntoView({block:'start'});return;
 }
 if(b.hasAttribute('data-rfq-remove')){saved.items.splice(Number(b.dataset.rfqRemove),1);persist();render();return}switch(b.dataset.rfq){case 'copy':for(const x of config.getQuote().items)add(x);render();break;case 'search':config.home();break;case 'all':saved.selected=suppliers().map(n=>n.id);persist();render();root.querySelector('details').open=true;break;case 'none':saved.selected=[];persist();render();root.querySelector('details').open=true;break;case 'export':prepare();break;}});
 nav.addEventListener('click',open);
 document.addEventListener('click',e=>{const b=e.target.closest('[data-action="add-to-procurement"]');if(!b)return;try{const ok=add(config.getItem(b.dataset.offerId));b.textContent=ok?'Dodato u nabavku':'Već u nabavci';}catch(err){b.textContent='Nije dodato';}});
 return {open,hide,restoreCatalog:importer.restoreCatalog,isOpen:()=>opened,refresh:()=>{if(opened)render()}};
}
window.DemetraProcurement={create};
})();
