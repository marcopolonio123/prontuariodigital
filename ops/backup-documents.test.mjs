import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { snapshot } from './backup-documents.mjs';

async function fixture(run) {
  const workdir = await fs.mkdtemp(path.join(tmpdir(),'docs-test-'));
  const source = new Map();
  const destination = new Map();
  let writes = 0;
  const put = (key,body,etag) => {
    const bytes = Buffer.from(body);
    source.set(key,{bytes,item:{bucket:'test',key,size:bytes.length,
      etag:etag || createHash('md5').update(bytes).digest('hex'),modified:'2026-12-01T00:00:00.000Z'}});
  };
  const io = {
    workdir,
    listSource:async () => [...source.values()].map(v => ({...v.item})),
    inventory:async () => new Map([...destination].map(([key,body]) => [key,body.length])),
    fetch:async (item,file) => fs.writeFile(file,source.get(item.key).bytes),
    store:async file => {
      const bytes = await fs.readFile(file);
      const backupKey = `documentos/incremental/objetos/${randomUUID()}.age`;
      destination.set(backupKey,bytes);
      writes++;
      return {backupKey,encryptedSize:bytes.length};
    },
  };
  try { await run({io,put,source,destination,writes:()=>writes}); }
  finally { await fs.rm(workdir,{recursive:true,force:true}); }
}

test('first snapshot includes Unicode paths and empty folder markers',()=>fixture(async f=>{
  f.put('pasta/receita José.pdf','document'); f.put('pasta vazia/','');
  const result=await snapshot(f.io);
  assert.equal(result.copied,2);assert.equal(result.entries.length,2);
  assert.equal(result.entries[1].size,0);
}));
test('unchanged snapshot reuses existing versions',()=>fixture(async f=>{
  f.put('a','one');const first=await snapshot(f.io);
  const second=await snapshot({...f.io,previous:first});
  assert.equal(second.copied,0);assert.equal(second.reused,1);assert.equal(f.writes(),1);
}));
test('same-size edit gets a new version, old version remains',()=>fixture(async f=>{
  f.put('a','one');const first=await snapshot(f.io);f.put('a','two');
  const second=await snapshot({...f.io,previous:first});
  assert.equal(second.copied,1);assert.equal(f.destination.size,2);
  assert.notEqual(first.entries[0].backupKey,second.entries[0].backupKey);
}));
test('source deletion removes catalog entry but never deletes backup',()=>fixture(async f=>{
  f.put('a','one');const first=await snapshot(f.io);f.source.clear();
  const second=await snapshot({...f.io,previous:first});
  assert.equal(second.entries.length,0);assert.equal(f.destination.size,1);
}));
test('missing destination object is uploaded again',()=>fixture(async f=>{
  f.put('a','one');const first=await snapshot(f.io);f.destination.clear();
  const second=await snapshot({...f.io,previous:first});assert.equal(second.copied,1);
}));
test('non-MD5 ETag is always fetched again',()=>fixture(async f=>{
  f.put('a','one','multipart-2');const first=await snapshot(f.io);
  const second=await snapshot({...f.io,previous:first});assert.equal(second.copied,1);
}));
test('bad source checksum aborts before upload',()=>fixture(async f=>{
  f.put('a','one','0'.repeat(32));
  await assert.rejects(snapshot(f.io),/alterada/);assert.equal(f.writes(),0);
}));
test('mid-run inventory change aborts catalog publication',()=>fixture(async f=>{
  f.put('a','one');let calls=0;
  await assert.rejects(snapshot({...f.io,listSource:async()=>{
    calls++;if(calls===2)f.put('b','two');return f.io.listSource();
  }}),/mudaram/);
}));
test('upload failure leaves previous catalog unchanged',()=>fixture(async f=>{
  f.put('a','one');const first=await snapshot(f.io);const original=JSON.stringify(first);
  f.put('a','two');
  await assert.rejects(snapshot({...f.io,previous:first,store:async()=>{throw Error('upload failed');}}));
  assert.equal(JSON.stringify(first),original);assert.equal(f.destination.size,1);
}));
