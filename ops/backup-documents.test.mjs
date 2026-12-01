import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { snapshot, decryptFile, digest } from './backup-documents.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

test('real age roundtrip handles empty markers, binary documents, wrong keys and corruption',
  {skip:!process.env.MYDOCTOR_TEST_AGE}, async () => {
    const age = process.env.MYDOCTOR_TEST_AGE;
    const keygen = path.join(path.dirname(age),'age-keygen');
    const dir = await fs.mkdtemp(path.join(tmpdir(),'age-regression-'));
    try {
      const key = path.join(dir,'key');
      const wrong = path.join(dir,'wrong');
      await exec(keygen,['-o',key]);
      await exec(keygen,['-o',wrong]);
      const {stdout:recipient} = await exec(keygen,['-y',key]);
      for (const [label,body] of [['empty',Buffer.alloc(0)],['binary',Buffer.from([0,255,1,2,0,97])]]) {
        const original=path.join(dir,label), encrypted=original+'.age', recovered=original+'.recovered';
        await fs.writeFile(original,body);
        await exec(age,['-r',recipient.trim(),'-o',encrypted,original]);
        await decryptFile(key,encrypted,recovered,age);
        assert.equal(await digest(original),await digest(recovered));
        assert.equal((await fs.stat(recovered)).mode & 0o777,0o600);
        await assert.rejects(decryptFile(wrong,encrypted,original+'.wrong',age));
        const bytes=await fs.readFile(encrypted);bytes[bytes.length-1]^=1;
        await fs.writeFile(original+'.corrupt',bytes);
        await assert.rejects(decryptFile(key,original+'.corrupt',original+'.bad',age));
      }
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
  });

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
