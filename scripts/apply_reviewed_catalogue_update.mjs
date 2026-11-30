import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {fileURLToPath} from 'node:url';
import {hasReviewedRateEvidence,validateReviewedRsdConversion} from './currency-normalization.mjs';

export const ALLOWED_FILES=['data/kataloske-stavke.json','data/biljke.json','data/rasadnici.json','data/price-sync-status.json','scripts/catalog-scope.json','scripts/price-sources.json'];
export const sha256=b=>createHash('sha256').update(b).digest('hex');
const fail=message=>{throw new Error(message)},hex=/^[a-f0-9]{64}$/,id=/^[a-z0-9][a-z0-9._-]{0,99}$/i;
const arrayPaths={
 'data/kataloske-stavke.json':['offers'], 'data/biljke.json':['plants'], 'data/rasadnici.json':['nurseries'],
 'scripts/catalog-scope.json':['plants','nurseryIds','sources'],
 'scripts/price-sources.json':['scope/allowedPlantIds','scope/allowedNurseryIds']
};
function keys(obj,allowed){if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!allowed.includes(k)))fail('Unknown manifest fields');}
function safe(value,depth=0){
 if(depth>30)fail('Data nesting limit');
 if(typeof value==='number'&&!Number.isFinite(value))fail('Nonfinite data');
 if(typeof value==='string'&&(/(?:^|[^a-z0-9])[a-z]:[\\/]|\\\\[^\\]+\\|file:\/\/|(?:^|[\s"'=(])\/(?:Users|home|mnt|workspace|tmp|etc|root)(?:\/|$)/i.test(value)||/^(?:javascript|data|vbscript):/i.test(value)))fail('Private path or executable URL in new data');
 if(value&&typeof value==='object')for(const[k,v]of Object.entries(value)){if(['__proto__','prototype','constructor'].includes(k))fail('Prototype key');safe(v,depth+1);}
 if(['function','undefined','symbol','bigint'].includes(typeof value))fail('Non JSON data');
}
const unique=(rows,label)=>{const values=rows.map(r=>typeof r==='string'?r:r.id);if(values.some(v=>!id.test(v||''))||new Set(values).size!==values.length)fail('Invalid or duplicate identities: '+label);return new Set(values);};
function newOffer(o){
 if(!o||!id.test(o.id||'')||!id.test(o.plantId||'')||!id.test(o.nurseryId||''))fail('New offer identity');
 const e=o.sourceEvidence||{},p=o.priceEvidence||{};
 const row=e.row??p.row,located=(Number.isInteger(e.page)&&e.page>0)||(typeof e.sheet==='string'&&e.sheet.trim());
 if(!hex.test(e.sourceSha256||'')||typeof e.sourceFile!=='string'||!e.sourceFile.trim()||!located||!((Number.isInteger(row)&&row>0)||(typeof row==='string'&&row.trim()&&row.length<100)))fail('New offer source row proof');
 if(typeof o.price!=='number'||!Number.isFinite(o.price)||!(o.price>0)||o.currency!=='EUR'||(p.sourceSha256||p.sha256)!==e.sourceSha256)fail('New offer requires proven positive EUR unit price');
 if(o.sourceCurrency==='RSD')validateReviewedRsdConversion(o);
 else if(o.sourceCurrency!=='EUR'||o.sourceAmount!==o.price||p.amount!==o.price||p.currency!=='EUR'||hasReviewedRateEvidence(o))fail('New offer requires proven positive EUR unit price or an explicitly reviewed RSD batch conversion');
 if(typeof o.unit!=='string'||!o.unit.trim()||o.unit.length>30)fail('New offer unit is required');
 if(o.image||o.photo?.image)fail('New photos use the separate photo workflow');
 if(o.dataOrigin!=='rasadnici-ponude-zip')fail('New offer origin');
}
export async function prepareReviewedUpdate({repo,manifest,expectedBase}){
 keys(manifest,['schemaVersion','baseCommit','reviewedOfferIds','files']);safe(manifest);
 if(manifest.schemaVersion!==1||!/^[a-f0-9]{40}$/.test(manifest.baseCommit||'')||manifest.baseCommit!==expectedBase)fail('Stale or invalid base commit');
 if(!Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>6||!Array.isArray(manifest.reviewedOfferIds))fail('Invalid file/offer lists');
 unique(manifest.reviewedOfferIds,'reviewedOfferIds');
 const root=await fs.realpath(repo),original={},candidate={},buffers={},requested=new Set();
 for(const name of ALLOWED_FILES){const full=path.join(root,name),real=await fs.realpath(full);if((await fs.lstat(full)).isSymbolicLink()||path.relative(root,real).replaceAll('\\','/').toLowerCase()!==name.toLowerCase())fail('Symlink target');buffers[name]=await fs.readFile(full);original[name]=JSON.parse(buffers[name]);candidate[name]=structuredClone(original[name]);}
 const oldPlants=unique(original['data/biljke.json'].plants,'plants'),oldNurseries=unique(original['data/rasadnici.json'].nurseries,'nurseries');
 for(const file of manifest.files){
  keys(file,['path','beforeSha256','afterSha256','format','operations']);
  if(!ALLOWED_FILES.includes(file.path)||requested.has(file.path))fail('Unknown or duplicate file path');requested.add(file.path);
  if(!hex.test(file.beforeSha256||'')||!hex.test(file.afterSha256||'')||sha256(buffers[file.path])!==file.beforeSha256)fail('Stale before hash');
  if(!['compact','pretty2'].includes(file.format)||!Array.isArray(file.operations)||!file.operations.length||file.operations.length>10000)fail('Invalid serialization/operations');
  const doc=candidate[file.path];
  for(const op of file.operations){
   keys(op,['op','path','value','offerId']);if(!['add','replace'].includes(op.op)||!Array.isArray(op.path)||op.path.some(p=>!['string','number'].includes(typeof p)||['__proto__','prototype','constructor'].includes(p)))fail('Forbidden operation/path');
   safe(op.value);const p=op.path;
   if(op.op==='replace'&&p.length===1&&p[0]==='updatedAt'&&Object.hasOwn(doc,'updatedAt')){if(typeof op.value!=='string'||!Number.isFinite(Date.parse(op.value)))fail('Invalid update date');doc.updatedAt=op.value;continue;}
   if(file.path==='data/price-sync-status.json'&&op.op==='replace'&&p.length===0){const old=original[file.path];if(op.value?.schemaVersion!==1||op.value.sourceReadable!==true||op.value.verificationScope!=='new-or-changed-materials'||!Number.isFinite(Date.parse(op.value.checkedAt))||(op.value.catalogReviewComplete===true&&old.catalogReviewComplete!==true)||(op.value.archiveAllDocumentsRead===true&&old.archiveAllDocumentsRead!==true)||!equal(op.value.lastFullArchiveReview,old.lastFullArchiveReview))fail('Invalid incremental status or new full-archive claim');candidate[file.path]=structuredClone(op.value);continue;}
   if(file.path==='data/kataloske-stavke.json'&&op.op==='replace'&&p.length===3&&p[0]==='offers'&&Number.isInteger(p[1])&&p[2]==='additionalParameters'){
    const old=original[file.path].offers[p[1]],current=doc.offers[p[1]];
    if(!old||old.id!==op.offerId||!manifest.reviewedOfferIds.includes(old.id)||!equal(old.additionalParameters,[])||!equal(current.additionalParameters,[])||!old.specification||!equal(op.value,[{label:'Izvorna mera (osa nije navedena)',value:old.specification}]))fail('Unreviewed existing-offer change');
    current.additionalParameters=structuredClone(op.value);continue;
   }
   const arrayPath=p.slice(0,-1).join('/');
   if(op.op!=='add'||p.at(-1)!=='-'||!arrayPaths[file.path]?.includes(arrayPath))fail('Only append new identities or reviewed display repair');
   let rows=doc;for(const part of p.slice(0,-1)){if(!rows||!Object.hasOwn(rows,part))fail('Missing array path');rows=rows[part];}if(!Array.isArray(rows))fail('Append target is not array');
   if(file.path==='data/kataloske-stavke.json')newOffer(op.value);
   rows.push(structuredClone(op.value));
  }
 }
 const plants=candidate['data/biljke.json'].plants,nurseries=candidate['data/rasadnici.json'].nurseries,offers=candidate['data/kataloske-stavke.json'].offers;
 const plantIds=unique(plants,'plants'),nurseryIds=unique(nurseries,'nurseries');unique(offers,'offers');
 // An unchanged original row cannot become a new price merely by gaining a new ID.
 const sourceKey=o=>{const e=o.sourceEvidence||{},p=o.priceEvidence||{},sha=e.sourceSha256||p.sourceSha256||p.sha256,row=e.row??p.row,cell=e.priceCell??p.priceCell;if(!sha||(!row&&!cell))return null;return JSON.stringify([sha,e.sheet||p.sheet||'',cell?['cell',cell]:['page-row',e.page??p.page??'',row],...['plantId','nurseryId','seedlingType','height','circumference','crownWidth','rootBall','potSize','rootType','specification','unit'].map(k=>o[k]??'')]);};
 const seenSourceRows=new Set(original['data/kataloske-stavke.json'].offers.map(sourceKey).filter(Boolean));
 for(const o of offers.slice(original['data/kataloske-stavke.json'].offers.length)){const key=sourceKey(o);if(seenSourceRows.has(key))fail('Duplicate original source row/variant under new ID');seenSourceRows.add(key);}
 for(const o of offers)if(!plantIds.has(o.plantId)||!nurseryIds.has(o.nurseryId))fail('Dangling catalogue reference');
 for(const p of plants)if(!oldPlants.has(p.id)&&(!p.latinName?.trim()||p.image||p.photo?.image||!offers.some(o=>o.plantId===p.id)))fail('Invalid or unwitnessed new plant identity/photo');
 for(const n of nurseries)if(!oldNurseries.has(n.id)&&(!n.name?.trim()||!offers.some(o=>o.nurseryId===n.id)))fail('Invalid or unwitnessed new nursery');
 const scope=candidate['scripts/catalog-scope.json'],prices=candidate['scripts/price-sources.json'];
 unique(scope.plants,'scope plants');unique(scope.nurseryIds,'scope nurseries');unique(scope.sources,'scope sources');unique(prices.scope.allowedPlantIds,'price plant scope');unique(prices.scope.allowedNurseryIds,'price nursery scope');
 for(const p of plants)if(!scope.plants.some(x=>x.id===p.id&&x.latinName===p.latinName)||!prices.scope.allowedPlantIds.includes(p.id))fail('Plant registry not synchronized');
 for(const n of nurseries)if(!scope.nurseryIds.includes(n.id)||!prices.scope.allowedNurseryIds.includes(n.id))fail('Nursery registry not synchronized');
 for(const p of scope.plants.slice(original['scripts/catalog-scope.json'].plants.length))if(oldPlants.has(p.id)||!plantIds.has(p.id))fail('Scope append is not new identity');
 for(const [list,old,valid]of[[scope.nurseryIds,original['scripts/catalog-scope.json'].nurseryIds,nurseryIds],[prices.scope.allowedPlantIds,original['scripts/price-sources.json'].scope.allowedPlantIds,plantIds],[prices.scope.allowedNurseryIds,original['scripts/price-sources.json'].scope.allowedNurseryIds,nurseryIds]])for(const v of list.slice(old.length))if(old.includes(v)||!valid.has(v))fail('Registry append is not new identity');
 for(const s of scope.sources.slice(original['scripts/catalog-scope.json'].sources.length)){keys(s,['id','sha256','kind']);if(!hex.test(s.sha256||'')||s.kind!=='private_offer'||!offers.some(o=>o.sourceEvidence?.sourceSha256===s.sha256))fail('Invalid source registry identity');}
 const changes=manifest.files.map(f=>{const bytes=Buffer.from(JSON.stringify(candidate[f.path],null,f.format==='pretty2'?2:undefined)+'\n');if(sha256(bytes)!==f.afterSha256)fail('Expected after hash mismatch');return{path:f.path,before:buffers[f.path],bytes,sha256:f.afterSha256};});
 return{root,changes};
}
export async function applyReviewedUpdate(options){
 const prepared=await prepareReviewedUpdate(options),staged=[],done=[];
 try{
  for(const c of prepared.changes){const target=path.join(prepared.root,c.path),suffix='.reviewed-'+randomUUID(),stage=target+suffix,backup=stage+'.backup';staged.push({target,stage,backup});await fs.writeFile(stage,c.bytes,{flag:'wx'});await fs.writeFile(backup,c.before,{flag:'wx'});}
  for(let i=0;i<staged.length;i++){await options.beforeRename?.(i);await fs.rename(staged[i].stage,staged[i].target);done.push(staged[i]);}
 }catch(error){for(const c of done.reverse())await fs.rename(c.backup,c.target);throw error;}
 finally{await Promise.allSettled(staged.flatMap(c=>[fs.rm(c.stage,{force:true}),fs.rm(c.backup,{force:true})]));}
 return prepared.changes.map(({path,sha256,bytes})=>({path,sha256,bytes:bytes.length}));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),get=f=>args[args.indexOf(f)+1];
 const bytes=await fs.readFile(get('--manifest'));if(bytes.length>4*1024*1024)fail('Manifest too large');
 console.log(JSON.stringify(await applyReviewedUpdate({repo:get('--repo'),manifest:JSON.parse(bytes),expectedBase:get('--expected-base')}),null,2));
}
