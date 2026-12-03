import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPublishedBytes,PUBLIC_BASE} from '../verify_reviewed_publication.mjs';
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
