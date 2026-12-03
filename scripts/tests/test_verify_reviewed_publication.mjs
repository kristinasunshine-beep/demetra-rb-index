import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {verifyPublishedBytes,detectReviewedCandidate,PUBLIC_BASE} from '../verify_reviewed_publication.mjs';
const candidate='a'.repeat(40),bytes=Buffer.from('{"plants":[]}\n'),expected=[{path:'data/biljke.json',bytes}];
test('public byte proof uses fixed public host, exact candidate and exact full hash',async()=>{
 let seen;
 const result=await verifyPublishedBytes(expected,{candidate,fetcher:async(url,options)=>{seen=url;assert.equal(options.headers['Cache-Control'],'no-cache');return{status:200,url:String(url),arrayBuffer:async()=>bytes};}});
 assert.equal(seen.origin,new URL(PUBLIC_BASE).origin);assert.equal(seen.searchParams.get('reviewed'),candidate);assert.equal(result[0].bytes,bytes.length);assert.equal(result[0].sha256.length,64);
});
for(const damage of ['old bytes','HTTP failure','foreign redirect'])test('reject '+damage,async()=>{
 await assert.rejects(verifyPublishedBytes(expected,{candidate,fetcher:async()=>({status:damage==='HTTP failure'?404:200,url:damage==='foreign redirect'?'https://example.com/':PUBLIC_BASE,arrayBuffer:async()=>damage==='old bytes'?Buffer.from('{}'):bytes})}));
});
test('cannot publish proof for private path or an unspecified commit',async()=>{
 await assert.rejects(verifyPublishedBytes([{path:'private.xlsx',bytes}],{candidate,fetcher:async()=>{throw Error('should not request');}}));
 await assert.rejects(verifyPublishedBytes(expected,{candidate:'main'}));
});

async function manifestChain(t){
 const repo=await fs.mkdtemp(path.join(os.tmpdir(),'demetra-public-classifier-'));
 t.after(()=>fs.rm(repo,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe'],windowsHide:true}).trim();
 git('init','--quiet');git('config','user.name','Classifier test');git('config','user.email','classifier@example.invalid');git('config','commit.gpgsign','false');git('config','core.autocrlf','false');
 await fs.mkdir(path.join(repo,'data'));
 const manifestPath=path.join(repo,'data/reviewed-update.json');
 await fs.writeFile(manifestPath,'{}\n');git('add','.');git('commit','--quiet','-m','test: baseline');
 const base=git('rev-parse','HEAD');
 await fs.writeFile(manifestPath,JSON.stringify({schemaVersion:2,mode:'verify-only',baseCommit:base,reviewedOfferIds:[],files:[]})+'\n');
 git('add','.');git('commit','--quiet','-m','data: reviewed manifest');
 return{repo,git};
}
test('ordinary documentation repair immediately after manifest is skipped',async t=>{
 const {repo,git}=await manifestChain(t);
 await fs.mkdir(path.join(repo,'docs'));await fs.writeFile(path.join(repo,'docs/repair.md'),'Infrastructure repair\n');
 git('add','.');git('commit','--quiet','-m','docs: repair update protocol');
 assert.equal(detectReviewedCandidate(repo,git('rev-parse','HEAD')),null);
});
test('canonical candidate subject cannot bypass rejection of code changes',async t=>{
 const {repo,git}=await manifestChain(t);
 await fs.writeFile(path.join(repo,'index.html'),'<html>unreviewed code</html>\n');
 git('add','.');git('commit','--quiet','-m','data: pripremi pregledanu dopunu kataloga');
 assert.throws(()=>detectReviewedCandidate(repo,git('rev-parse','HEAD')),/non-data file/);
});
