// Real Chromium, real XLSX/PDF/OCR, real UI + localStorage. No supplier emails or public writes.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import fs from 'node:fs';
import {resolve,join,extname,sep} from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=resolve(import.meta.dirname,'../..');
const option=name=>process.argv.find(a=>a.startsWith('--'+name+'='))?.slice(name.length+3);
const {chromium}=require(option('playwright')||process.env.PDF_PLAYWRIGHT_PATH||'playwright');
const X=require('../../assets/vendor/xlsx-0.20.3.full.min.js');
const qa=resolve(option('qa')||process.env.DEMETRA_NABAVKA_QA||join(root,'work/nabavka-qa'));fs.mkdirSync(qa,{recursive:true});
const mime={'.html':'text/html','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.wasm':'application/wasm','.pdf':'application/pdf','.json':'application/json'};
const server=createServer((req,res)=>{
 try{const url=new URL(req.url,'http://localhost');const base=url.pathname.startsWith('/qa/')?qa:root;const path=resolve(base,'.'+(base===qa?url.pathname.slice(3):url.pathname));if(!path.startsWith(base+sep))throw Error('path');res.setHeader('Content-Type',mime[extname(path)]||'application/octet-stream');res.end(fs.readFileSync(path));}catch{res.statusCode=404;res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const executablePath=option('browser')||process.env.DEMETRA_CHROME_PATH;
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
const page=await browser.newPage({acceptDownloads:true});
const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Browser error:',e.message);});
const origin='http://127.0.0.1:'+server.address().port;
const ledgerKey='demetra-rb-index:nabavka-imports:v1';
const report={};
try{
 await page.goto(origin+'/index.html');await page.waitForFunction(()=>document.getElementById('plant-search').getAttribute('aria-busy')===null);
 assert.equal(await page.locator('#search-status').textContent(),'');
 // Seed a request with genuine catalog identity, then use the visible production Export button.
 await page.evaluate(async()=>{
  const plants=await fetch('/data/biljke.json').then(r=>r.json()),offers=await fetch('/data/kataloske-stavke.json').then(r=>r.json());
  const p=plants.plants.find(p=>p.latinName==='Acer campestre'),o=offers.offers.find(o=>o.plantId===p.id);
  const item=window.DemetraQuoteCore.normalizeItem({plantId:p.id,offerId:o.id,latinName:p.latinName,quantity:'3',parameters:[['Tip sadnice','Standard'],['Visina sadnice','300 cm'],['Obim sadnice','18-20 cm']]});
  localStorage.setItem('demetra-rb-index:nabavka:v1',JSON.stringify({items:[item],selected:['arbor'],contacts:{},history:[]}));
 });
 await page.reload();await page.waitForFunction(()=>document.getElementById('plant-search').getAttribute('aria-busy')===null);
 await page.locator('#open-procurement').click();
 assert.equal(await page.locator('#rfq-send').isDisabled(),true);
 const download=page.waitForEvent('download');await page.locator('[data-rfq="export"]').click();
 const file=await download;const requestPath=join(qa,file.suggestedFilename());await file.saveAs(requestPath);
 const history=await page.evaluate(()=>JSON.parse(localStorage.getItem('demetra-rb-index:nabavka:v1')).history[0]);
 const draftDownload=page.waitForEvent('download');
 await page.locator('[data-eml]').click();
 const eml=fs.readFileSync(await (await draftDownload).path(),'utf8');
 assert.match(eml,/^X-Unsent: 1\r\n/);
 assert.equal(eml.split('\r\n')[1],'To: '+history.suppliers[0].email);
 const attachment=eml.split('filename="'+history.id+'.xlsx"')[1];
 assert.ok(attachment,'Excel attachment for the exported request');
 assert.deepEqual(Buffer.from(attachment.split('\r\n\r\n')[1].split('\r\n--')[0],'base64'),fs.readFileSync(requestPath));
 report.draftWithMatchingAttachment=true;
 await page.locator('[data-rfq="import"]').click();
 const panel=page.locator('#rfq-import-host'),date=panel.locator('#rfq-import-date');
 assert.equal(await panel.locator('#rfq-import-file').isVisible(),false);
 assert.equal(await panel.locator('#rfq-import-export').isVisible(),false);
 for(const width of [1440,390,320,768]){
  await page.setViewportSize({width,height:920});
  await panel.screenshot({path:join(qa,'uvoz-'+width+'.png')});
  assert(await panel.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'form overflow '+width);
 }
 await page.setViewportSize({width:1440,height:920});
 const picker=page.waitForEvent('filechooser');await panel.locator('#rfq-import-choose').press('Enter');
 await (await picker).setFiles({name:'nije.pdf',mimeType:'application/pdf',buffer:Buffer.from('not PDF')});
 await date.fill('31.02.2026.');await date.press('Enter');
 assert.equal(await date.getAttribute('aria-invalid'),'true');
 await panel.locator('#rfq-import-nursery').selectOption('arbor');
 await date.fill('16122026');await date.press('Enter');
 await page.waitForFunction(()=>document.getElementById('rfq-import-status').textContent.includes('Sadržaj nije PDF'));
 assert.equal(await date.inputValue(),'16.12.2026.');
 await panel.locator('#rfq-import-clear').click();
 assert.equal(await panel.locator('#rfq-import-preview').textContent(),'');
 await date.fill('');await date.press('Tab');
 const book=X.read(fs.readFileSync(requestPath),{type:'buffer'}),sheet=book.Sheets[book.SheetNames[0]];
 assert.equal(sheet.H19?.v||'','');sheet.H19={t:'n',v:1};
 const filled=X.write(book,{type:'buffer',bookType:'xlsx'});const filledPath=join(qa,'filled-response.xlsx');fs.writeFileSync(filledPath,filled);
 await page.locator('#rfq-import-request').selectOption(history.id);
 await panel.locator('#rfq-import-drop').evaluate((drop,data)=>{
  const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'ispunjen.xlsx'));
  drop.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}));
 },Buffer.from(filled).toString('base64'));
 assert.match(await panel.locator('#rfq-import-choose').innerText(),/ispunjen.xlsx/);
 assert.equal(await page.locator('[data-import-select]').count(),0);
 await page.locator('#rfq-import-picker').fill('2026-12-16');
 assert.equal(await date.inputValue(),'16.12.2026.');
 report.dropBeforeDate=true;
 await page.locator('[data-import-select]').waitFor();assert.equal(await page.locator('[data-import-select]').count(),1);
 assert.equal(await page.locator('#rfq-import-apply').isDisabled(),true);
 await page.locator('[data-import-select]').check();await page.locator('#rfq-import-confirm').check();
 await page.locator('[data-import-select]').uncheck();
 assert.equal(await page.locator('#rfq-import-confirm').isChecked(),false);
 await page.locator('[data-import-select]').check();await page.locator('#rfq-import-confirm').check();await page.locator('#rfq-import-apply').click();
 await page.waitForFunction(()=>document.getElementById('rfq-import-status').textContent.includes('Rezervna kopija je automatski sačuvana.'));
 assert.match(await page.locator('#rfq-import-status').textContent(),/Nove kartice · 0  \|  Nove cene · 1/);
 const first=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),ledgerKey);assert.equal(first.offers.length,1);assert.equal(first.offers[0].price,1);
 const backupDownload=page.waitForEvent('download');await panel.locator('#rfq-import-export').click();
 assert.deepEqual(JSON.parse(fs.readFileSync(await (await backupDownload).path(),'utf8')),first);
 await page.reload();await page.locator('#rfq-import-file').waitFor({state:'attached'});
 assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).offers.length,ledgerKey),1);
 const older=page.waitForEvent('download');await page.locator('[data-eml]').click();
 const savedMessage=fs.readFileSync(await (await older).path(),'utf8');
 const savedExcel=Buffer.from(savedMessage.split('filename="'+history.id+'.xlsx"')[1].split('\r\n\r\n')[1].split('\r\n--')[0],'base64');
 const regenerated=X.read(savedExcel,{type:'buffer'}),original=regenerated.Sheets[regenerated.SheetNames[0]];
 assert.equal(original.H19?.v||'','');assert.equal(original.L19.v,sheet.L19.v);
 assert.equal(original.B19.v,sheet.B19.v);assert.equal(original.D19.v,sheet.D19.v);assert.equal(original.F19.v,sheet.F19.v);
 report.savedRequestAttachment=true;
 await page.evaluate(id=>window.DemetraNavigation.openPlant(id),first.offers[0].plantId);
 await page.locator('#plant-dialog[open]').waitFor();
 assert(await page.locator('[data-offer-id="'+first.offers[0].id+'"]').count()>0,'Imported EUR 1 offer is available on the actual card');
 await page.evaluate(()=>document.getElementById('plant-dialog').close());await page.locator('#open-procurement').click();
 await page.locator('#rfq-import-nursery').selectOption('arbor');await page.locator('#rfq-import-date').fill('2026-12-16');await page.locator('#rfq-import-request').selectOption(history.id);
 await page.locator('#rfq-import-file').setInputFiles(filledPath);await page.locator('[data-import-select]').waitFor();
 assert.equal(await page.locator('[data-import-select]').isDisabled(),true);
 report.xlsx={exported:true,filledAndImported:true,priceOneVisible:true,reload:true,duplicateBlocked:true};
 // Formula cells are never treated as a trustworthy quoted amount.
 sheet.H19={t:'n',v:75,f:'SUM(25,50)'};const formulaPath=join(qa,'formula.xlsx');fs.writeFileSync(formulaPath,X.write(book,{type:'buffer',bookType:'xlsx'}));
 await page.locator('#rfq-import-file').setInputFiles(formulaPath);await page.waitForFunction(()=>document.getElementById('rfq-import-preview').textContent.includes('Formula'));
 assert.equal(await page.locator('[data-import-select]').isDisabled(),true);report.formulaBlocked=true;
 // A multi-page workbook keeps selections, but changing metadata clears each confirmation.
 await panel.locator('#rfq-import-clear').click();
 await panel.locator('#rfq-import-request').selectOption('');
 const large=X.utils.book_new();
 X.utils.book_append_sheet(large,X.utils.aoa_to_sheet([['Plant','Specification','Unit','Price EUR'],...Array.from({length:61},(_,i)=>['Acer campestre','Height: '+(100+i)+' cm','pcs',10+i])]),'Items');
 await panel.locator('#rfq-import-file').setInputFiles({name:'large.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from(X.write(large,{type:'buffer',bookType:'xlsx'}))});
 await page.locator('[data-import-select="0"]').check();
 assert.equal(await panel.locator('[data-import-select]').count(),60);
 await panel.locator('[data-page="1"]').click();
 await page.locator('[data-import-select="60"]').check();
 assert.equal(await panel.locator('#rfq-import-count').textContent(),'Izabrano 2 od 61');
 await panel.locator('[data-page="-1"]').click();assert(await page.locator('[data-import-select="0"]').isChecked());
 await panel.locator('#rfq-import-confirm').check();
 await date.fill('15.12.2026.');await date.press('Enter');
 await page.locator('[data-import-select="0"]').waitFor();
 assert.equal(await panel.locator('#rfq-import-count').textContent(),'Izabrano 0 od 61');
 assert(await panel.locator('#rfq-import-apply').isDisabled());
 await panel.locator('#rfq-import-clear').click();
 await date.fill('16.12.2026.');await date.press('Enter');
 report.pagingAndRevalidation=true;
 // Actual PDF.js and Tesseract, using the exact runtime installed for publication.
 report.pdf=await page.evaluate(async()=>{
  const result=[];
  for(const name of ['offer-text.pdf','offer-scan.pdf']){
   const blob=await fetch('/qa/'+name).then(r=>r.blob());
   const parsed=await window.DemetraRfqDocuments.readDocument(new File([blob],name,{type:'application/pdf'}));
   result.push({name,rows:parsed.rows.map(r=>({name:r.name,price:r.price,eligible:r.eligible,page:r.page,ocr:r.ocr,reason:r.reason}))});
  }return result;
 });
 for(const pdf of report.pdf){assert(pdf.rows.some(r=>r.eligible&&r.price===12.5),JSON.stringify(pdf));}
 assert.deepEqual(report.pdf[0].rows.filter(r=>r.eligible).map(r=>r.page),[1,2]);
 assert(report.pdf[1].rows.some(r=>r.ocr));
 await page.locator('#rfq-import-request').selectOption('');
 await page.locator('#rfq-import-file').setInputFiles(join(qa,'offer-text.pdf'));await page.locator('[data-import-select]').first().waitFor();
 await page.locator('[data-import-select]').first().check();await page.locator('#rfq-import-confirm').check();await page.locator('#rfq-import-apply').click();
 await page.waitForFunction(()=>document.getElementById('rfq-import-status').textContent.includes('Rezervna kopija je automatski sačuvana.'));
 assert.match(await page.locator('#rfq-import-status').textContent(),/Nove kartice · 1  \|  Nove cene · 1/);
 assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).offers.length,ledgerKey),2);
 const newCard=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).plants[0].id,ledgerKey);
 await page.evaluate(id=>window.DemetraNavigation.openPlant(id),newCard);await page.locator('#plant-dialog[open]').waitFor();
 assert.match(await page.locator('#plant-dialog-content').textContent(),/Quercus testensis/);
 await page.evaluate(()=>document.getElementById('plant-dialog').close());await page.locator('#open-procurement').click();
 // Backup is automatic; recover from loss of the primary ledger in the same browser.
 await page.waitForFunction(()=>new Promise(resolve=>{
  const req=indexedDB.open('demetra-rb-index:nabavka-backup:v1',1);
  req.onerror=()=>resolve(false);
  req.onsuccess=()=>{const db=req.result;try{const tx=db.transaction('snapshots','readonly'),get=tx.objectStore('snapshots').get('latest');get.onsuccess=()=>resolve(get.result?.offers?.length===2);get.onerror=()=>resolve(false);tx.oncomplete=()=>db.close();}catch{db.close();resolve(false);}};
 }));
 assert.equal(await page.locator('#rfq-import-backup,#rfq-import-restore').count(),0);
 await page.evaluate(k=>localStorage.removeItem(k),ledgerKey);
 await page.reload();await page.waitForFunction(()=>document.getElementById('plant-search').getAttribute('aria-busy')===null);
 await page.locator('#rfq-import-file').waitFor({state:'attached'});
 assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).offers.length,ledgerKey),2);
 await page.evaluate(id=>window.DemetraNavigation.openPlant(id),newCard);await page.locator('#plant-dialog[open]').waitFor();
 assert.match(await page.locator('#plant-dialog-content').textContent(),/Quercus testensis/);
 await page.evaluate(()=>document.getElementById('plant-dialog').close());await page.locator('#open-procurement').click();
 report.backupRestored=true;
 // Failure to store must never create an in-memory phantom price.
 await page.locator('#rfq-import-nursery').selectOption('arbor');await page.locator('#rfq-import-date').fill('2026-12-16');
 await page.evaluate(()=>{window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('quota','QuotaExceededError')};});
 await page.locator('#rfq-import-file').setInputFiles(join(qa,'offer-scan.pdf'));await page.locator('[data-import-select]').first().waitFor();await page.locator('[data-import-select]').first().check();await page.locator('#rfq-import-confirm').check();await page.locator('#rfq-import-apply').click();
 assert.equal(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).offers.length,ledgerKey),2);report.storageFailurePreserved=true;
 await page.evaluate(()=>Storage.prototype.setItem=window.originalSetItem);
 for(const width of [390,1440]){await page.setViewportSize({width,height:900});await page.screenshot({path:join(qa,'nabavka-'+width+'.png'),fullPage:true});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'viewport overflow '+width);}
 assert.deepEqual(errors,[]);report.browserErrors=errors;
 fs.writeFileSync(join(qa,'browser-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await browser.close();await new Promise(r=>server.close(r));}
