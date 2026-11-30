import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {applyReviewedUpdate,sha256} from '../apply_reviewed_catalogue_update.mjs';
import {NBS_URL,toEuros,normalizeOfferCurrency,normalizeDocument,checkNormalizedPrices,validateReviewedRsdConversion} from '../currency-normalization.mjs';

const legacyRates={schemaVersion:1,base:'EUR',quote:'RSD',rate:117.6203,rateDate:'2026-11-13',sourceUrl:NBS_URL};
const stableUrl='https://webappcenter.nbs.rs/ExchangeRateWebApp/ExchangeRate/IndexPrint?ExchangeRateListID=2b88fdda-8300-4cca-b3da-5bf501b33d3f';
const freshRates={schemaVersion:1,base:'EUR',quote:'RSD',rate:117.6464,rateDate:'2026-11-30',source:'NBS official middle rate',sourceUrl:stableUrl,listNumber:'228',fetchedAt:'2026-11-30T12:00:00.000Z',sourceResponseSha256:'f'.repeat(64)};
const C='data/kataloske-stavke.json',P='data/biljke.json',N='data/rasadnici.json',S='scripts/catalog-scope.json',R='scripts/price-sources.json',T='data/price-sync-status.json';
const base='a'.repeat(40),encode=value=>Buffer.from(JSON.stringify(value)+'\n');
function reviewedOffer(amount=5800){
  const sourceSha256='1'.repeat(64),currencyEvidence={currency:'RSD',sourceSha256,origin:'owner-confirmed-source-currency'};
  return {id:'record-new-rsd',plantId:'plant-a',nurseryId:'nursery-a',price:toEuros(amount,freshRates.rate),currency:'EUR',sourceAmount:amount,sourceCurrency:'RSD',sourceDate:'2026-11-30',unit:'kom',image:'',dataOrigin:'rasadnici-ponude-zip',
    sourceEvidence:{sourceFile:'reviewed-photo.jpg',sourceSha256,page:1,row:2},sourceCurrencyEvidence:structuredClone(currencyEvidence),
    priceEvidence:{sourceSha256,amount,currency:'RSD',currencyEvidence:structuredClone(currencyEvidence)},
    priceConversion:{status:'converted',fromCurrency:'RSD',toCurrency:'EUR',originalAmount:amount,rate:freshRates.rate,rateDate:freshRates.rateDate,sourceUrl:stableUrl,calculatedAt:'2026-11-30T13:00:00.000Z',reviewedRate:structuredClone(freshRates),ownerAuthorization:{kind:'batch-rsd-to-eur',batchId:'photo-offers-20261130',sourceSha256,sourceDate:'2026-11-30',authorizedAt:'2026-11-30T10:00:00.000Z'}}};
}
function nativeOffer(){return {id:'record-new-eur',plantId:'plant-a',nurseryId:'nursery-a',price:12.5,currency:'EUR',sourceAmount:12.5,sourceCurrency:'EUR',unit:'kom',image:'',dataOrigin:'rasadnici-ponude-zip',sourceEvidence:{sourceFile:'offer.pdf',sourceSha256:'2'.repeat(64),page:1,row:1},priceEvidence:{sourceSha256:'2'.repeat(64),amount:12.5,currency:'EUR'}};}
function legacyOffer(){return normalizeOfferCurrency({id:'record-old-rsd',plantId:'plant-a',nurseryId:'nursery-a',price:5800,currency:'RSD',priceEvidence:{amount:5800,currency:'RSD'}},legacyRates,{now:'2026-11-13T09:00:00.000Z'});}
async function fixture(t){
  const repo=await fs.mkdtemp(path.join(os.tmpdir(),'demetra-reviewed-rsd-'));
  t.after(async()=>{assert.equal(path.dirname(path.resolve(repo)),path.resolve(os.tmpdir()));assert.ok(path.basename(repo).startsWith('demetra-reviewed-rsd-'));await fs.rm(repo,{recursive:true,force:true});});
  const data={
    [C]:{schemaVersion:1,updatedAt:'2026-11-13T09:00:00.000Z',offers:[legacyOffer()]},
    [P]:{schemaVersion:1,plants:[{id:'plant-a',latinName:'Prunus serrulata Kanzan'}]},
    [N]:{schemaVersion:1,nurseries:[{id:'nursery-a',name:'Reviewed nursery'}]},
    [S]:{schemaVersion:1,plants:[{id:'plant-a',latinName:'Prunus serrulata Kanzan'}],nurseryIds:['nursery-a'],sources:[]},
    [R]:{schemaVersion:1,scope:{allowedPlantIds:['plant-a'],allowedNurseryIds:['nursery-a']},onlineUpdatesEnabled:false},
    [T]:{schemaVersion:1,checkedAt:'2026-11-13T09:00:00.000Z',sourceReadable:true},
    'data/exchange-rates.json':legacyRates
  };
  for(const[file,doc]of Object.entries(data)){await fs.mkdir(path.dirname(path.join(repo,file)),{recursive:true});await fs.writeFile(path.join(repo,file),encode(doc));}
  return{repo,data};
}
function manifest(data,offers){const after=structuredClone(data[C]);after.offers.push(...offers);return {schemaVersion:1,baseCommit:base,reviewedOfferIds:offers.map(o=>o.id),files:[{path:C,beforeSha256:sha256(encode(data[C])),afterSha256:sha256(encode(after)),format:'compact',operations:offers.map(value=>({op:'add',path:['offers','-'],value}))}]};}

test('append mixed native EUR and reviewed fresh-rate RSD while preserving legacy records and archived FX',async t=>{
  const f=await fixture(t),old=structuredClone(f.data[C].offers[0]),m=manifest(f.data,[nativeOffer(),reviewedOffer()]);
  await applyReviewedUpdate({repo:f.repo,manifest:m,expectedBase:base});
  const after=JSON.parse(await fs.readFile(path.join(f.repo,C),'utf8'));
  assert.equal(after.offers.length,3);assert.deepEqual(after.offers[0],old);assert.equal(after.offers[2].price,49.3);assert.equal(after.offers[2].priceEvidence.amount,5800);assert.equal(after.offers[2].priceEvidence.currency,'RSD');
  assert.deepEqual(checkNormalizedPrices(after,legacyRates),{priced:3,converted:2});
  assert.deepEqual(await fs.readFile(path.join(f.repo,'data/exchange-rates.json')),encode(legacyRates));
  for(const file of [P,N,S,R,T])assert.deepEqual(await fs.readFile(path.join(f.repo,file)),encode(f.data[file]));
});

test('normalization of mixed dated conversions is idempotent and keeps reviewed rate/timestamp/source proofs',()=>{
  const doc={updatedAt:'unchanged',offers:[legacyOffer(),nativeOffer(),reviewedOffer()]},before=structuredClone(doc);
  assert.deepEqual(normalizeDocument(doc,legacyRates,{now:'2027-04-01T00:00:00.000Z'}),{changed:0,converted:2,native:1,unresolved:0});assert.deepEqual(doc,before);
  normalizeOfferCurrency(doc.offers[2],{...legacyRates,rate:100},{now:'2028-01-01T00:00:00.000Z'});assert.deepEqual(doc,before);
});
for(const options of [{sourceAmount:5900},{sourceCurrency:'EUR'},{sourceEvidence:{currency:'RSD',origin:'changed'}}])test('reviewed conversion cannot be revalued or relabeled by '+JSON.stringify(options),()=>{
  const offer=reviewedOffer(),before=structuredClone(offer);assert.throws(()=>normalizeOfferCurrency(offer,legacyRates,options),/immutable/);assert.deepEqual(offer,before);
});
test('legacy conversion still uses strict archived global rate even beside new per-offer rates',()=>{
  const old=legacyOffer(),before=structuredClone(old);assert.throws(()=>checkNormalizedPrices({offers:[old]},freshRates),/konverzije/);assert.deepEqual(old,before);
  const forged={...old,priceConversion:{...old.priceConversion,rate:freshRates.rate}};assert.throws(()=>checkNormalizedPrices({offers:[forged]},legacyRates),/konverzije/);
});
test('reviewed evidence supports another explicitly dated list, rather than a hardcoded batch/date/rate',()=>{
  const offer=reviewedOffer(1000),p=offer.priceConversion;p.reviewedRate={...p.reviewedRate,rate:118.5,rateDate:'2027-01-29',listNumber:'21',fetchedAt:'2027-02-01T07:00:00.000Z'};
  Object.assign(p,{rate:118.5,rateDate:'2027-01-29',calculatedAt:'2027-02-01T08:00:00.000Z'});p.sourceUrl=p.reviewedRate.sourceUrl=stableUrl.replace('2b88fdda-8300-4cca-b3da-5bf501b33d3f','11111111-2222-4333-8444-555555555555');Object.assign(p.ownerAuthorization,{batchId:'another-explicit-batch',sourceDate:'2027-02-01',authorizedAt:'2027-02-01T06:00:00.000Z'});offer.sourceDate='2027-02-01';offer.price=8.44;validateReviewedRsdConversion(offer);assert.equal(offer.sourceAmount,1000);
});
test('conversion rounds the original unit amount once to cents, including half-cent boundaries',()=>{
  for(const [amount,rate,expected]of [[5800,117.6464,49.3],[117.6464,117.6464,1],[58.8232,117.6464,0.5],[0.5,100,0.01],[1.5,100,0.02],[2.675,1,2.68]]){
    assert.equal(toEuros(amount,rate),expected);const offer=reviewedOffer(amount);offer.priceConversion.rate=rate;offer.priceConversion.reviewedRate.rate=rate;offer.price=expected;validateReviewedRsdConversion(offer);
  }
});
test('captured RFC3339 timestamps retain their offset and submillisecond evidence',()=>{
  const offer=reviewedOffer();offer.priceConversion.reviewedRate.fetchedAt='2026-11-30T12:00:00.283463+00:00';const before=structuredClone(offer);validateReviewedRsdConversion(offer);normalizeOfferCurrency(offer,legacyRates);assert.deepEqual(offer,before);
});

const damages={
  'missing reviewed rate':o=>delete o.priceConversion.reviewedRate,
  'missing owner authorization':o=>delete o.priceConversion.ownerAuthorization,
  'unknown rate evidence field':o=>o.priceConversion.reviewedRate.unreviewed='extra',
  'incomplete rate response proof':o=>delete o.priceConversion.reviewedRate.sourceResponseSha256,
  'invalid response hash':o=>o.priceConversion.reviewedRate.sourceResponseSha256='not-a-hash',
  'wrong rate base':o=>o.priceConversion.reviewedRate.base='USD',
  'nonnumeric rate':o=>o.priceConversion.reviewedRate.rate=true,
  'missing official list number':o=>o.priceConversion.reviewedRate.listNumber='',
  'invalid rate date':o=>o.priceConversion.reviewedRate.rateDate='2026-02-30',
  'rate after source date':o=>{o.priceConversion.rateDate='2026-12-01';o.priceConversion.reviewedRate.rateDate='2026-12-01';},
  'fetch before rate date':o=>o.priceConversion.reviewedRate.fetchedAt='2026-11-29T10:00:00.000Z',
  'calculation before fetch':o=>o.priceConversion.calculatedAt='2026-11-30T11:00:00.000Z',
  'invalid calculation timestamp':o=>o.priceConversion.calculatedAt='not-a-date',
  'rolled-over calculation hour':o=>o.priceConversion.calculatedAt='2026-11-30T24:00:00.000Z',
  'owner source hash mismatch':o=>o.priceConversion.ownerAuthorization.sourceSha256='3'.repeat(64),
  'owner source date mismatch':o=>o.priceConversion.ownerAuthorization.sourceDate='2026-11-29',
  'owner authorization before source date':o=>o.priceConversion.ownerAuthorization.authorizedAt='2026-11-29T10:00:00.000Z',
  'price evidence hash mismatch':o=>o.priceEvidence.sourceSha256='3'.repeat(64),
  'price evidence relabeled EUR':o=>o.priceEvidence.currency='EUR',
  'converted amount in original price proof':o=>o.priceEvidence.amount=o.price,
  'missing source currency proof':o=>delete o.sourceCurrencyEvidence,
  'currency proof not source bound':o=>o.sourceCurrencyEvidence.sourceSha256='3'.repeat(64),
  'price currency proof missing':o=>delete o.priceEvidence.currencyEvidence,
  'original amount mismatch':o=>o.priceConversion.originalAmount=5900,
  'rate value mismatch':o=>o.priceConversion.rate=100,
  'EUR result off by one cent':o=>o.price+=0.01,
  'boolean source amount':o=>o.sourceAmount=true,
  'non-EUR display price':o=>o.currency='RSD',
  'source relabeled EUR':o=>o.sourceCurrency='EUR',
  'unbound owner batch':o=>o.priceConversion.ownerAuthorization.batchId='',
};
for(const [name,damage]of Object.entries(damages))test('reject '+name+' without mutating source evidence',()=>{
  const offer=reviewedOffer();damage(offer);const before=structuredClone(offer);assert.throws(()=>validateReviewedRsdConversion(offer),/reviewed RSD/);assert.throws(()=>normalizeOfferCurrency(offer,legacyRates),/reviewed RSD/);assert.throws(()=>checkNormalizedPrices({offers:[offer]},legacyRates),/reviewed RSD/);assert.deepEqual(offer,before);
});
for(const invalidUrl of [stableUrl.replace('https:','http:'),stableUrl.replace('webappcenter.nbs.rs','nbs.rs.evil.example'),stableUrl.replace('https://','https://user:secret@'),stableUrl+'&extra=1',stableUrl+'#section','https://webappcenter.nbs.rs/other-page','https://webappcenter.nbs.rs/ExchangeRateWebApp/ExchangeRate/CurrentMiddleRate'])test('reject nonstable/nonofficial evidence URL '+invalidUrl,()=>{
  const offer=reviewedOffer();offer.priceConversion.sourceUrl=invalidUrl;offer.priceConversion.reviewedRate.sourceUrl=invalidUrl;assert.throws(()=>validateReviewedRsdConversion(offer),/NBS|rate/);
});
test('publisher rejects incomplete converted-source proof before changing any file',async t=>{
  const f=await fixture(t),offer=reviewedOffer();delete offer.priceConversion.ownerAuthorization;
  await assert.rejects(applyReviewedUpdate({repo:f.repo,manifest:manifest(f.data,[offer]),expectedBase:base}),/reviewed RSD/);
  for(const[file,doc]of Object.entries(f.data))assert.deepEqual(await fs.readFile(path.join(f.repo,file)),encode(doc));
});
