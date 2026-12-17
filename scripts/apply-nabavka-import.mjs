// Explicit, local publication of a reviewed Nabavka JSON export. No network or credentials.
import fs from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {createContext,Script} from 'node:vm';
import {createHash,randomUUID} from 'node:crypto';
const require=createRequire(import.meta.url);
const Import=require('../assets/nabavka-import-core.js');
export const FILES=['data/biljke.json','data/kataloske-stavke.json','scripts/catalog-scope.json','scripts/price-sources.json'];
const json=x=>JSON.stringify(x,null,2)+'\n';

export function buildPlan({plants,offers,nurseries,scope,config},batch,now=new Date().toISOString()){
  const catalog={plants:plants.plants,offers:offers.offers,nurseries:nurseries.nurseries};
  const added=Import.validateBatch(batch,catalog);
  const next=structuredClone({plants,offers,scope,config});
  next.plants.plants.push(...added.plants);
  next.offers.offers.push(...added.offers);
  for(const plant of added.plants){
    const evidence=added.offers.filter(o=>o.plantId===plant.id).map(o=>({
      id:o.id,sourceId:'rfq-'+o.sourceEvidence.sourceSha256,
      sourceSha256:o.sourceEvidence.sourceSha256,sourceFile:o.sourceEvidence.sourceFile,
      sheet:o.sourceEvidence.sheet,row:o.sourceEvidence.row,page:o.sourceEvidence.page,
      rawNameSha256:createHash('sha256').update(plant.latinName).digest('hex')
    }));
    if(!evidence.length)throw Error('Nova biljka nema potvrđenu ponudu: '+plant.id);
    next.scope.plants.push({id:plant.id,latinName:plant.latinName,offerEvidence:evidence});
    next.config.scope.allowedPlantIds.push(plant.id);
  }
  if(added.plants.length)next.plants.updatedAt=now;
  if(added.offers.length)next.offers.updatedAt=now;
  const sameIds=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
  if(!sameIds(next.plants.plants.map(p=>p.id),next.scope.plants.map(p=>p.id))||
     !sameIds(next.plants.plants.map(p=>p.id),next.config.scope.allowedPlantIds))throw Error('Obuhvat biljaka nije usklađen.');
  if(next.config.sources.some(s=>s.enabled!==false))throw Error('Online ažuriranje cena mora ostati isključeno.');
  // Existing source records must survive byte-for-byte at object level, including inactive history.
  for(const [old,current,key] of [[plants,next.plants,'plants'],[offers,next.offers,'offers']]){
    for(let i=0;i<old[key].length;i++)if(JSON.stringify(old[key][i])!==JSON.stringify(current[key][i]))throw Error('Promenjen istorijski zapis.');
  }
  return {...next,added:{plants:added.plants.length,offers:added.offers.length}};
}

export function applyImport(repo,batch,{write=false}={}){
  repo=resolve(repo);
  const paths=[...FILES,'data/rasadnici.json'];
  const original=new Map(paths.map(p=>[p,fs.readFileSync(join(repo,p),'utf8')]));
  const documents=Object.fromEntries(['plants','offers','scope','config','nurseries'].map((k,i)=>[k,JSON.parse(original.get(paths[i]))]));
  const plan=buildPlan(documents,batch);
  const html=fs.readFileSync(join(repo,'index.html'),'utf8');
  const code=html.match(/\/\/ BEGIN CATALOG CORE\r?\n([\s\S]*?)\/\/ END CATALOG CORE/)?.[1];
  if(!code)throw Error('Nedostaje validacija kataloga.');
  const catalog={schemaVersion:1,sourcePolicy:plan.offers.sourcePolicy,updatedAt:plan.offers.updatedAt,
    plants:plan.plants.plants,offers:plan.offers.offers,nurseries:documents.nurseries.nurseries};
  const context=createContext({URL,atob:globalThis.atob,window:{DemetraRfqImport:Import},catalogJSON:JSON.stringify(catalog)},
    {codeGeneration:{strings:false,wasm:false}});
  new Script(code+'\nvalidateImport(JSON.parse(catalogJSON));').runInContext(context,{timeout:10000});
  const values=[plan.plants,plan.offers,plan.scope,plan.config];
  const changes=FILES.flatMap((p,i)=>{
    // Preserve all original formatting if the document is semantically unchanged.
    const old=JSON.parse(original.get(p));
    return JSON.stringify(old)===JSON.stringify(values[i])?[]:[{path:p,text:json(values[i])}];
  });
  if(write&&changes.length){
    const lock=join(repo,'.nabavka-import.lock');
    const fd=fs.openSync(lock,'wx');
    const staged=[],replaced=[];
    try{
      for(const [p,text] of original)if(fs.readFileSync(join(repo,p),'utf8')!==text)throw Error('Katalog je u međuvremenu promenjen; ponovi pregled.');
      for(const c of changes){const temp=join(repo,c.path+'.'+randomUUID()+'.tmp');fs.writeFileSync(temp,c.text,{flag:'wx'});staged.push({target:join(repo,c.path),temp,path:c.path});}
      for(const s of staged){fs.renameSync(s.temp,s.target);replaced.push(s);}
    }catch(error){
      for(const s of replaced.reverse())fs.writeFileSync(s.target,original.get(s.path));
      throw error;
    }finally{
      for(const s of staged)if(fs.existsSync(s.temp))fs.unlinkSync(s.temp);
      fs.closeSync(fd);fs.unlinkSync(lock);
    }
  }
  return {ok:true,mode:write?'write':'preview',added:plan.added,files:changes.map(x=>x.path),
    preserved:{plants:documents.plants.plants.length,offers:documents.offers.offers.length},
    note:write?'Lokalne izmene spremne za proveru i commit; ništa nije poslato.':'Pregled bez upisa. Za primenu dodaj --write.'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const args=process.argv.slice(2),file=args.find(a=>!a.startsWith('--'));
    if(!file)throw Error('Upotreba: node scripts/apply-nabavka-import.mjs paket.json [--write] [--repo=putanja]');
    if(args.some(a=>a.startsWith('--')&&a!=='--write'&&!a.startsWith('--repo=')))throw Error('Nepoznata opcija.');
    const repo=args.find(a=>a.startsWith('--repo='))?.slice(7)||resolve(import.meta.dirname,'..');
    if(fs.statSync(file).size>20*1024*1024)throw Error('Paket je veći od 20 MB.');
    console.log(JSON.stringify(applyImport(repo,JSON.parse(fs.readFileSync(file,'utf8')),{write:args.includes('--write')}),null,2));
  }catch(error){console.error('Uvoz nije primenjen: '+error.message);process.exitCode=1;}
}
