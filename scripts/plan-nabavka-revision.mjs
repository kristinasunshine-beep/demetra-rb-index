import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  if (process.argv.length !== 4) throw Error('Usage: node scripts/plan-nabavka-revision.mjs previous.json incoming.json');
  const [previous,incoming] = process.argv.slice(2).map(path=>JSON.parse(readFileSync(path,'utf8')));
  const result = planQuoteRevision(previous,incoming);
  const summary = {};
  for (const row of result) summary[row.classification] = (summary[row.classification] ?? 0)+1;
  console.log(JSON.stringify({summary,rows:result},null,2));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
