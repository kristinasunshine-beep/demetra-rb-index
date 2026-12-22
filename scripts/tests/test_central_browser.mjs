// Full workstation → mocked Graph → actual XLSX reply → confirmation → INDEX card.
// No Microsoft call is permitted: all fetchImpl URLs are intercepted below.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {configFromEnv,createService} from '../../server/graph/service.mjs';
const require=createRequire(import.meta.url),root=path.resolve(import.meta.dirname,'../..');
const {chromium}=require(process.env.PDF_PLAYWRIGHT_PATH||'playwright');
const X=require('../../assets/vendor/xlsx-0.20.3.full.min.js');
const Core=require('../../assets/nabavka-import-core.js');
const Quote=require('../../assets/moja-ponuda-core.js');
const email='test-nursery@example.invalid',token='synthetic-test-token-0123456789abcdef';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'demetra-central-browser-'));
const config=configFromEnv({DEMETRA_LOCAL_UI:'true',DEMETRA_API_TOKEN:token,DEMETRA_PRIVATE_DIR:dir,DEMETRA_GRAPH_LIVE:'true',DEMETRA_SEND_ENABLED:'true',GRAPH_TENANT_ID:'12345678-1234-1234-1234-123456789abc',GRAPH_CLIENT_ID:'12345678-1234-1234-1234-123456789abc',GRAPH_CLIENT_SECRET:'synthetic',GRAPH_MAILBOX:'office@demetrarb.com',GRAPH_ALLOWED_RECIPIENTS:email});
const plants=JSON.parse(fs.readFileSync(path.join(root,'data/biljke.json'))).plants,offers=JSON.parse(fs.readFileSync(path.join(root,'data/kataloske-stavke.json'))).offers;
const plant=plants.find(p=>p.latinName==='Acer campestre'),offer=offers.find(o=>o.plantId===plant.id);
const item=Quote.normalizeItem({offerId:offer.id,plantId:plant.id,latinName:plant.latinName,parameters:[['Visina sadnice','300 cm']],quantity:'2'});
const sendCalls=[],getCalls=[];let reply;
const json=v=>Response.json(v);
const fetchImpl=async(raw,opts)=>{
 const u=new URL(raw);
 if(u.hostname==='login.microsoftonline.com')return json({access_token:'mock',expires_in:3600});
 assert.equal(u.hostname,'graph.microsoft.com');assert(u.pathname.includes('/users/office%40demetrarb.com/'));
 if(u.pathname.endsWith('/sendMail')){
  const body=JSON.parse(opts.body);sendCalls.push(body);const doc=body.message.attachments[0];
  const wb=X.read(Buffer.from(doc.contentBytes,'base64'),{type:'buffer'}),sheet=wb.Sheets[wb.SheetNames[0]];
  assert.equal(sheet.H19?.v||'','');sheet.H19={t:'n',v:77.25};
  reply={subject:body.message.subject,fileName:doc.name,contentBytes:Buffer.from(X.write(wb,{type:'buffer',bookType:'xlsx'})).toString('base64')};
  return new Response(null,{status:202});
 }
 getCalls.push(u.pathname);
 if(u.pathname.endsWith('/mailFolders/inbox/messages')){
  return json({value:reply?[{id:'good',subject:reply.subject,from:{emailAddress:{address:email}},hasAttachments:true,receivedDateTime:'2026-12-16T12:00:00Z'},{id:'notmatched',subject:reply.subject,from:{emailAddress:{address:'wrong@example.invalid'}},hasAttachments:true}]:[]});
 }
 if(u.pathname.endsWith('/messages/good/attachments'))return json({value:[{id:'response',name:reply.fileName,size:10,isInline:false}]});
 if(u.pathname.endsWith('/messages/good/attachments/response'))return json({'@odata.type':'#microsoft.graph.fileAttachment',id:'response',name:reply.fileName,contentBytes:reply.contentBytes});
 throw Error('Unexpected Graph path '+u.pathname);
};
const server=createService(config,{fetchImpl});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
 assert.equal((await fetch(origin+'/data/rasadnici.json')).status,200);
 assert.equal((await fetch(origin+'/.git/config')).status,401);
 assert.equal((await fetch(origin+'/api/central/status')).status,401);
 assert.equal((await fetch(origin+'/api/central/status',{headers:{Authorization:'Bearer '+token,Origin:'https://other.invalid'}})).status,403);
 browser=await chromium.launch({headless:true,...(process.env.DEMETRA_CHROME_PATH?{executablePath:process.env.DEMETRA_CHROME_PATH}:{})});
 const page=await browser.newPage({acceptDownloads:true}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.request().url().startsWith(origin)||r.request().url().startsWith('data:')?r.continue():r.abort());
 await page.goto(origin+'/index.html',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.getElementById('plant-search').getAttribute('aria-busy')===null);
 await page.evaluate(({item,email})=>localStorage.setItem('demetra-rb-index:nabavka:v1',JSON.stringify({items:[item],selected:['arbor'],contacts:{arbor:email},history:[]})),{item,email});
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>document.getElementById('plant-search').getAttribute('aria-busy')===null);
 await page.locator('#open-procurement').click();
 assert(await page.locator('#rfq-send').isDisabled());
 await page.locator('#central-token').fill(token);await page.locator('[data-central="connect"]').click();
 await page.locator('[data-central="prepare"]').waitFor();
 assert.equal(await page.locator('#rfq-send').isEnabled(),true);
 await page.locator('[data-central="prepare"]').click();await page.locator('[data-central-approve]').waitFor();
 assert.equal(sendCalls.length,0);assert(await page.locator('[data-central-send]').isDisabled());
 const excel=page.waitForEvent('download');await page.locator('[data-central-workbook]').click();const file=await excel;
 assert.match(file.suggestedFilename(),/^RFQ-.*\.xlsx$/);
 await page.locator('[data-central-approve]').check();await page.locator('[data-central-send]').click();
 await page.waitForFunction(()=>document.getElementById('central-notice').textContent.includes('Zahtev obrađen'));
 assert.equal(sendCalls.length,1);assert.equal(sendCalls[0].message.toRecipients[0].emailAddress.address,email);
 await page.locator('[data-central="poll"]').click();await page.locator('[data-central-review]').waitFor();
 assert.equal(await page.locator('[data-central-review]').count(),1);
 await page.locator('[data-central-review]').click();await page.locator('#central-review a[href^="#plant="]').waitFor();
 assert.equal(await page.locator('[data-central="confirm"]').count(),0);
 assert.match(await page.locator('#central-review').innerText(),/Automatski evidentirano/);
 await page.locator('[data-central="close-review"]').click();
 const ledger=await page.evaluate(()=>JSON.parse(localStorage.getItem('demetra-rb-index:nabavka-imports:v1')));
 assert.equal(ledger.offers.length,1);assert.equal(ledger.offers[0].price,77.25);
 await page.locator('[data-central="poll"]').click();await page.waitForFunction(()=>document.getElementById('central-notice').textContent.includes('Novi dokumenti: 0'));
 assert.equal(await page.locator('[data-central-review]').count(),1);
 assert.equal(sendCalls.length,1);
 for(const width of [390,1440]){await page.setViewportSize({width,height:900});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
 assert(!await page.evaluate(secret=>Object.values(localStorage).some(s=>s.includes(secret))||Object.values(sessionStorage).some(s=>s.includes(secret)),token));
 const n=await page.evaluate(()=>JSON.parse(localStorage.getItem('demetra-rb-index:nabavka-imports:v1')).offers[0]);
 await page.evaluate(id=>window.DemetraNavigation.openPlant(id),n.plantId);await page.locator('#plant-dialog[open]').waitFor();
 assert(await page.locator('[data-offer-id="'+n.id+'"]').count()>0);
 assert.deepEqual(errors,[]);
 console.log('PASS: actual UI, empty-price Excel, explicit mock send, inbox, automatic private processing, durable catalog sync, visible card, duplicate prevention, mobile/desktop, no token storage or live network calls.');
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true,force:true});}
