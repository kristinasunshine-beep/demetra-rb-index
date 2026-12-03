import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createContext,Script} from 'node:vm';
import {fileURLToPath} from 'node:url';
import {ALLOWED_FILES} from './apply_reviewed_catalogue_update.mjs';

export const PUBLIC_BASE='https://kristinasunshine-beep.github.io/demetra-rb-index/';
export const PUBLIC_FILES=['index.html','service-worker.js','data/biljke.json','data/rasadnici.json','data/kataloske-stavke.json','data/price-sync-status.json','data/exchange-rates.json'];
const digest=b=>createHash('sha256').update(b).digest('hex');
const git=(repo,...args)=>execFileSync('git',args,{cwd:repo,maxBuffer:100*1024*1024});
const text=(repo,...args)=>git(repo,...args).toString('utf8').trim();

export async function verifyPublishedBytes(expected,{candidate,fetcher=fetch,attempt=0}={}){
 assert.match(candidate,/^[a-f0-9]{40}$/);
 const results=await Promise.all(expected.map(async file=>{
  assert(PUBLIC_FILES.includes(file.path),'Unknown public file');
  const url=new URL(file.path,PUBLIC_BASE);url.searchParams.set('reviewed',candidate);url.searchParams.set('attempt',String(attempt));
  const response=await fetcher(url,{headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(45000)});
  assert.equal(response.status,200,'Public HTTP failure: '+file.path);
  if(response.url)assert.equal(new URL(response.url).origin,new URL(PUBLIC_BASE).origin,'Unexpected public redirect');
  const bytes=Buffer.from(await response.arrayBuffer());
  assert.equal(digest(bytes),digest(file.bytes),'Public bytes differ: '+file.path);
  return{path:file.path,sha256:digest(bytes),bytes:bytes.length};
 }));
 return results;
}

export function verifyPublicCards(html,plants,nurseries,offers,requestedIds=[]){
 const core=html.match(/\/\/ BEGIN CATALOG CORE\n([\s\S]*?)\/\/ END CATALOG CORE/);
 const start=html.indexOf('const $ = (id)'),end=html.indexOf('function openRecord(id)');
 assert(core&&start>=0&&end>start,'Actual public card renderer is missing');
 const elements=new Map(),document={baseURI:PUBLIC_BASE,getElementById(id){if(!elements.has(id))elements.set(id,{innerHTML:'',textContent:''});return elements.get(id);}};
 const context=createContext({URL,atob:globalThis.atob,document},{codeGeneration:{strings:false,wasm:false}});
 const run=code=>new Script(code).runInContext(context,{timeout:15000});
 context.inputJSON=JSON.stringify({...offers,plants:plants.plants,nurseries:nurseries.nurseries});
 run(core[1]+'\n'+html.slice(start,end)+'\nstate.catalog=validateImport(JSON.parse(inputJSON)).data;');
 const byId=new Map(offers.offers.map(o=>[o.id,o]));
 const samples=requestedIds.length?requestedIds:offers.offers.filter(o=>!['needs_review','superseded'].includes(o.recordStatus)).slice(-2).map(o=>o.id);
 for(const id of samples){
  const offer=byId.get(id);assert(offer,'Published reviewed offer is missing: '+id);
  assert(!['needs_review','superseded'].includes(offer.recordStatus),'Reviewed offer is hidden: '+id);
  context.plantId=offer.plantId;run('renderRecord(plantById(plantId));');
  assert(elements.get('plant-dialog-content')?.innerHTML.includes('data-offer-id="'+id+'"'),'Offer is absent from the public card: '+id);
 }
 return{checkedOffers:samples.length,offerIds:samples};
}

export function detectReviewedCandidate(repo,candidate){
 assert.match(candidate,/^[a-f0-9]{40}$/);
 // A normal repair commit may immediately follow a manifest-only trigger.
 // The subject classifies candidates; it never replaces the checks below.
 if(text(repo,'show','-s','--format=%s',candidate)!=='data: pripremi pregledanu dopunu kataloga')return null;
 const parents=text(repo,'rev-list','--parents','-n','1',candidate).split(' ');
 if(parents.length!==2)return null;
 const trigger=parents[1],triggerParents=text(repo,'rev-list','--parents','-n','1',trigger).split(' ');
 if(triggerParents.length!==2)return null;
 const base=triggerParents[1];
 if(text(repo,'diff','--name-only',base,trigger)!=='data/reviewed-update.json')return null;
 const manifest=JSON.parse(git(repo,'show',trigger+':data/reviewed-update.json'));
 assert.equal(manifest.baseCommit,base,'Manifest base differs from original parent');
 assert.equal(text(repo,'rev-parse',candidate+':data/reviewed-update.json'),text(repo,'rev-parse',trigger+':data/reviewed-update.json'),'Candidate changed the reviewed manifest');
 const changed=text(repo,'diff','--name-only',trigger,candidate).split('\n').filter(Boolean);
 assert(changed.every(p=>ALLOWED_FILES.includes(p)),'Candidate changed a non-data file');
 if(!changed.length)assert(manifest.schemaVersion===2&&manifest.mode==='verify-only'&&manifest.files.length===0&&manifest.reviewedOfferIds.length===0,'Unexpected empty data candidate');
 return{base,trigger,manifest};
}

export async function verifyReviewedPublication({repo,candidate,fetcher=fetch,attempts=12,delayMs=10000}){
 const chain=detectReviewedCandidate(repo,candidate);
 if(!chain)return{schemaVersion:1,status:'skipped',reason:'not-a-reviewed-data-candidate',candidateCommit:candidate};
 // Deploy currently checks out main. A newer push can supersede this run; never
 // claim that a stale run has verified the newer or older public catalogue.
 if(text(repo,'ls-remote','origin','refs/heads/main').split(/\s/)[0]!==candidate)return{schemaVersion:1,status:'superseded',candidateCommit:candidate};
 const expected=PUBLIC_FILES.map(p=>({path:p,bytes:git(repo,'show',candidate+':'+p)}));
 let verified,lastError;
 for(let i=0;i<attempts;i++){
  try{verified=await verifyPublishedBytes(expected,{candidate,fetcher,attempt:i});break;}
  catch(error){lastError=error;if(i+1<attempts)await new Promise(resolve=>setTimeout(resolve,delayMs));}
 }
 if(!verified)throw lastError;
 const read=p=>JSON.parse(expected.find(f=>f.path===p).bytes);
 const plants=read('data/biljke.json'),nurseries=read('data/rasadnici.json'),offers=read('data/kataloske-stavke.json');
 const cards=verifyPublicCards(expected.find(f=>f.path==='index.html').bytes.toString('utf8'),plants,nurseries,offers,chain.manifest.reviewedOfferIds);
 assert.equal(text(repo,'ls-remote','origin','refs/heads/main').split(/\s/)[0],candidate,'Main changed during public verification');
 return{schemaVersion:1,status:'verified',candidateCommit:candidate,triggerCommit:chain.trigger,baseCommit:chain.base,manifestSha256:digest(git(repo,'show',candidate+':data/reviewed-update.json')),publicBase:PUBLIC_BASE,files:verified,cards,counts:{plants:plants.plants.length,nurseries:nurseries.nurseries.length,offers:offers.offers.length},currentStockVerified:false,verifiedAt:new Date().toISOString()};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),get=k=>args[args.indexOf(k)+1];
 const result=await verifyReviewedPublication({repo:get('--repo'),candidate:get('--candidate')});
 console.log('DEMETRA_REVIEWED_PUBLICATION '+JSON.stringify(result));
}
