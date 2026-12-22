// A read-only comparison of already extracted and normalized supplier rows.
// This does not parse an attachment, publish prices, or decide tender equivalence.
const str = v => String(v ?? '').trim().normalize('NFKC');
const key = v => str(v).toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐‑‒–—]/g, '-').replace(/\s+/g, ' ');
const specKey = v => key(v).replace(/\s*([:;])\s*/g, '$1').replace(/(\d)\s*-\s*(?=\d)/g, '$1-').replace(/(\d)\s*x\s*(?=\d)/g, '$1x');
const dateOk = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
const sameIdentity = (a,b) => key(a.name) === key(b.name) && specKey(a.spec) === specKey(b.spec) && a.unit === b.unit && a.kind === b.kind && str(a.alternativeFor) === str(b.alternativeFor);
const sameTerms = (a,b) => a.price === b.price && a.currency === b.currency && a.quantity === b.quantity && key(a.terms) === key(b.terms);
function index(rows) {
 const counts = new Map();
 for (const row of rows) {
  const p = str(row.position);
  if (!counts.has(p)) counts.set(p, []);
  counts.get(p).push(row);
 }
 return counts;
}
function issue(row) {
 if (row.sourceIssue) return row.sourceIssue;
 if (!str(row.position)) return 'missing-position';
 if (row.availability === 'unavailable') return '';
 if (row.kind !== 'exact' && row.kind !== 'alternative') return 'unclassified-row';
 if (!str(row.name) || !str(row.spec) || row.unit !== 'piece') return 'missing-identity-or-unit';
 if (!positive(row.price) || !Number.isInteger(row.quantity) || row.quantity < 1 || row.currency !== 'EUR') return 'unconfirmed-price-quantity-or-currency';
 if (row.kind === 'alternative' && !str(row.alternativeFor)) return 'alternative-without-base-position';
 return '';
}
export function planQuoteRevision(previous, incoming) {
 for (const quote of [previous, incoming]) {
  if (!quote || !str(quote.nurseryId) || !str(quote.quoteNumber) || !str(quote.projectKey) || !dateOk(quote.date) || !Array.isArray(quote.rows)) throw Error('Missing or invalid quote identity, date, or rows');
 }
 for (const field of ['nurseryId','quoteNumber','projectKey']) if (str(previous[field]) !== str(incoming[field])) throw Error('Quote identity mismatch: '+field);
 if (incoming.date < previous.date) throw Error('Incoming document is older than the baseline');
 const older = index(previous.rows), newer = index(incoming.rows);
 const results = [];
 for (const [position, entries] of newer) {
  const row = entries[0], olderEntries = older.get(position) ?? [];
  const prior = olderEntries[0] ?? null;
  const add = (classification, reason = '') => results.push({position, classification, reason, previous:prior, incoming:row});
  if (entries.length !== 1 || olderEntries.length > 1) { add('review','duplicate-position'); continue; }
  const invalid = issue(row);
  if (invalid) { add('review',invalid); continue; }
  if (row.availability === 'unavailable') {
   if (prior && prior.availability !== 'unavailable' && incoming.date === previous.date) add('review','same-day-conflict');
   else add('unavailable');
   continue;
  }
  if (prior && incoming.date === previous.date && (!sameIdentity(prior,row) || !sameTerms(prior,row))) { add('review','same-day-conflict'); continue; }
  if (prior && prior.availability !== 'unavailable') {
   if (!sameIdentity(prior,row)) { add('review','identity-or-specification-changed'); continue; }
   add(sameTerms(prior,row) ? 'unchanged' : 'revised');
   continue;
  }
  if (prior && !sameIdentity(prior,row)) { add('review','restocked-row-has-different-identity'); continue; }
  const base = newer.get(str(row.alternativeFor));
  if (row.kind === 'alternative' && (!base || base.length !== 1 || base[0].kind !== 'exact' || str(base[0].position) === position)) { add('review','unknown-or-ambiguous-base-position'); continue; }
  add(row.kind === 'alternative' ? 'new-alternative' : 'new-exact');
 }
 for (const [position, entries] of older) if (!newer.has(position)) {
  results.push({position, classification: entries.length === 1 ? 'absent' : 'review', reason: entries.length === 1 ? '' : 'duplicate-position', previous:entries[0], incoming:null});
 }
 return results;
}

// Native text PDF layout only; OCR and unknown document identities use the ordinary import path.
const lnorm = v => str(v).toLowerCase().replace(/[\s.'‘’‐‑–—-]/g,'');
const eur = v => Number(v.replace(/\./g,'').replace(',','.'));
export function extractLorbergBristol(pages,selectedDate) {
 if (pages.some(p=>p.ocr)) return null;
 const flat = pages.flatMap(p=>p.rows.map((cells,i)=>({line:cells.join(' ').trim(),page:p.page,row:i+1})));
 const text=flat.map(x=>x.line).join('\n');
 if (!/Lorberg Quality Plants/i.test(text)||!/Bristol Park\s*\/\//i.test(text)||!/\bUP\s*\/\s*EUR\b/i.test(text)||!/\bTP\s*\/\s*EUR\b/i.test(text)) return null;
 const numbers=[...new Set([...text.matchAll(/\bQuotation\s+no\.?\s+(\d+)\b/gi)].map(m=>m[1]))];
 const dates=[...new Set([...text.matchAll(/\bdate\s+(\d{2})\.(\d{2})\.(\d{4})\b/gi)].map(m=>m[3]+'-'+m[2]+'-'+m[1]))];
 if(numbers.length!==1||dates.length!==1||dates[0]!==selectedDate) throw Error('Broj ili datum Lorberg ponude nije jednoznačan ili se ne slaže sa izabranim datumom.');
 const quoteNumber=numbers[0],parsed=[];
 for (let i=0;i<flat.length;i++) {
  const {line,page,row}=flat[i], m=line.match(/^(\d+(?:\.\d+)?)\s+(\d+)\s+Stk\.\s+(.+)$/i);
  if(!m)continue;
  const position=m[1], quantity=Number(m[2]), alt=/^-\s*Alternativposition\s*-/i.test(m[3]);
  const money=[...m[3].matchAll(/(?:^|\s|\()(\d+(?:\.\d{3})*,\d{2})(?=\s|\)|$)/g)];
  const price=money.length===2&&quantity>0?eur(money[0][1]):null;
  const after=(step)=>flat[i+step]?.page===page?flat[i+step].line:'';
  const offered=(alt?after(1):m[3].slice(0,money[0]?.index??m[3].length)).trim();
  const specification=after(alt?2:1).trim();
  const validSpec=/^(?:H\b|Sol|Schirm|\d[ x]|Bod|Co\b|C\s*\d|Str\b|Stem\b)/i.test(specification);
  const sourceIssue=quantity>0&&(!/^[A-Z][a-z-]+\s/.test(offered)||!validSpec||price===null)?'incomplete-source-row':'';
  parsed.push({position,quantity,price,currency:'EUR',unit:'piece',kind:alt?'alternative':'exact',alternativeFor:alt&&position.includes('.')?position.split('.')[0]:'',name:offered,spec:specification,page,row,sourceIssue,...(quantity===0&&price===null&&money.every(x=>eur(x[1])===0)?{availability:'unavailable'}:{})});
 }
 if(!parsed.length)throw Error('U Lorberg PDF-u nema čitljivih pozicija za poređenje.');
 return {nurseryId:'lorberg',quoteNumber,projectKey:'bristol-park',date:dates[0],rows:parsed};
}
export function previewLorbergRevision(incoming,catalog,sourceSha256) {
 const matches=catalog.offers.filter(o=>o.nurseryId==='lorberg'&&dateOk(o.sourceDate)&&o.sourceDate<=incoming.date&&(o.sourceEvidence?.quoteIdentity?o.sourceEvidence.quoteIdentity.number===incoming.quoteNumber&&o.sourceEvidence.quoteIdentity.project===incoming.projectKey:str(o.sourceEvidence?.sourceFile).toLowerCase()==='angebot-nr '+incoming.quoteNumber+'.pdf')&&str(o.sourceEvidence?.quotePosition||o.sourceEvidence?.row));
 const date=matches.map(o=>o.sourceDate).sort().at(-1);
 const newByPosition=new Map(incoming.rows.map(r=>[r.position,r]));
 let previous={...incoming,date:date??incoming.date,rows:matches.filter(o=>o.sourceDate===date).map(o=>{
  const position=str(o.sourceEvidence.quotePosition||o.sourceEvidence.row),next=newByPosition.get(position);
  const alternative=position.includes('.')||next?.kind==='alternative';
  return {position,quantity:o.sourceEvidence.quantity??Number(String(o.availability??'').match(/Ponuđeno\s+(\d+)/i)?.[1]),unit:'piece',currency:o.currency,price:o.price,kind:alternative?'alternative':'exact',alternativeFor:alternative&&position.includes('.')?position.split('.')[0]:'',name:o.sourceEvidence.offeredName||o.sourceEvidence.sourceRawName,spec:o.sourceEvidence.rawSpecification||o.specification,plantId:o.plantId};
 })};
 const priorArchive=(catalog.quoteRevisions||[]).filter(q=>q.nurseryId===incoming.nurseryId&&q.quoteNumber===incoming.quoteNumber&&q.projectKey===incoming.projectKey&&q.date<=incoming.date&&Array.isArray(q.rows)).sort((a,b)=>a.date.localeCompare(b.date)).at(-1);
 if(priorArchive&&(!date||priorArchive.date>=date))previous=priorArchive;
 const plants=new Map();
 for(const p of catalog.plants){const k=lnorm(p.latinName);plants.set(k,plants.has(k)?null:p.id);}
 const toPlan = quote=>({...quote,rows:quote.rows.map(r=>({...r,name:lnorm(r.name),spec:str(r.spec).toLowerCase().replace(/[‐‑–—]/g,'-').replace(/[\s.]/g,'')}))});
 const decisions=planQuoteRevision(toPlan(previous),toPlan(incoming));
 const exactSource=/^[a-f0-9]{64}$/.test(sourceSha256||'')?matches.filter(o=>o.sourceDate===incoming.date&&o.sourceEvidence?.sourceSha256===sourceSha256):[];
 const orig=new Map(incoming.rows.map(r=>[r.position,r]));
 const prev=new Map(previous.rows.map(r=>[r.position,r]));
 return decisions.map(d=>{
  const next=orig.get(d.position), prior=prev.get(d.position);
  const published=exactSource.filter(o=>str(o.sourceEvidence.quotePosition||o.sourceEvidence.row)===d.position);
  // If the actual bytes and position match a published reviewed line, missing
  // quantity metadata in the old projection is not a new same-day conflict.
  const duplicate=published.length===1&&next&&!next.sourceIssue&&next.availability!=='unavailable'&&published[0].price===next.price&&lnorm(published[0].sourceEvidence.offeredName||published[0].sourceEvidence.sourceRawName)===lnorm(next.name)&&lnorm(published[0].sourceEvidence.rawSpecification||published[0].specification)===lnorm(next.spec);
  const link=duplicate?published[0].plantId:next?plants.get(lnorm(next.name)):prior?.plantId;
  return {...d,...(duplicate?{classification:'unchanged',reason:''}:{}),incoming:next??null,previous:prior??null,existingPlantId:link??null,firstOffer:!date&&!priorArchive};
 });
}
