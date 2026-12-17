import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { planQuoteRevision } from '../assets/nabavka-revision.mjs';
export { planQuoteRevision };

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
