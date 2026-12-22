// Optional acceptance check: use an authorized LOCAL original, never commit or upload the PDF.
// Usage: DEMETRA_REAL_PDF=/private/offer.pdf node scripts/tests/test_nabavka_real_pdf.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {previewNativePdf} from '../../server/graph/pdf-native.mjs';
import {createService,configFromEnv} from '../../server/graph/service.mjs';
const require=createRequire(import.meta.url),{chromium}=require(process.env.PDF_PLAYWRIGHT_PATH||'playwright');
const file=process.env.DEMETRA_REAL_PDF;
if(!file||!fs.existsSync(file))throw Error('Set DEMETRA_REAL_PDF to an authorized local original.');
const service=createService(configFromEnv({DEMETRA_LOCAL_UI:'true'}));
await new Promise(r=>service.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.env.DEMETRA_CHROME_PATH?{executablePath:process.env.DEMETRA_CHROME_PATH}:{})});
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+service.address().port+'/index.html');
 await page.waitForFunction(()=>document.getElementById('plant-search').getAttribute('aria-busy')===null);
 await page.locator('#open-procurement').click();
 await page.locator('#rfq-import-nursery').selectOption('lorberg');
 await page.locator('#rfq-import-date').fill('2026-12-16');
 await page.locator('#rfq-import-file').setInputFiles(file);
 await page.locator('#rfq-import-preview h3').waitFor({timeout:120000});
 const result=await page.evaluate(async({b64,name})=>{
  const data=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const catalog={plants:(await(await fetch('/data/biljke.json')).json()).plants,offers:(await(await fetch('/data/kataloske-stavke.json')).json()).offers};
  const parsed=await DemetraRfqDocuments.readDocument(new File([data],name),null,()=>{},undefined,{nurseryId:'lorberg',date:'2026-12-16',catalog});
  return {total:parsed.revision.quote.rows.length,priced:parsed.revision.quote.rows.filter(r=>r.price>0).length,unavailable:parsed.revision.quote.rows.filter(r=>r.availability==='unavailable').length,unchanged:parsed.revision.decisions.filter(r=>r.classification==='unchanged').length,review:parsed.revision.decisions.filter(r=>r.classification==='review').length};
 },{b64:fs.readFileSync(file).toString('base64'),name:path.basename(file)});
 assert.deepEqual(result,{total:69,priced:65,unavailable:4,unchanged:65,review:0});
 const root=path.resolve(import.meta.dirname,'../..'),catalog={plants:JSON.parse(fs.readFileSync(path.join(root,'data/biljke.json'))).plants,offers:JSON.parse(fs.readFileSync(path.join(root,'data/kataloske-stavke.json'))).offers};
 const native=await previewNativePdf(path.resolve(file),{nurseryId:'lorberg',sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')},catalog);
 if(native.mode==='pdf-revision')assert.deepEqual(native.revision.counts,{unchanged:65,unavailable:4});
 else assert.equal(native.mode,'pdf-operator-review');
 console.log('Native server PDF:',native.mode);
 assert.equal(await page.locator('#rfq-import-apply').count(),0);
 assert.equal(await page.evaluate(()=>localStorage.getItem('demetra-rb-index:nabavka-imports:v1')),null);
 assert.deepEqual(errors,[]);
 console.log('PASS original supplier PDF: 69 rows, 65 already published and unchanged, 4 unavailable, 0 spurious conflicts. No catalog writes.');
}finally{if(browser)await browser.close();await new Promise(r=>service.close(r));}
