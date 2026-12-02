import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { monthInBrazil,createVault,validateVault } from './backup-monthly-vault.mjs';
function fixture(){
  const month='2026-12',prefix=`cofre/mensal/${month}/${randomUUID()}/`;
  const inventory=new Map();let published=0;
  const source=[{bucket:'mydoctor-documentos',key:'pasta vazia/',size:0,sha256:'a'.repeat(64)},
    {bucket:'mydoctor-homologacao',key:'Exames/João.pdf',size:10,sha256:'b'.repeat(64)}];
  const io={month,prefix,documents:source,sourceCatalog:'weekly/provenance-only',
    databases:[{database:'mydoctor'},{database:'mydoctor_teste'}],
    archiveDatabase:async d=>{
      const e={kind:'database',database:d.database,size:10,sha256:'c'.repeat(64),encryptedSize:200,
        backupKey:prefix+`bancos/${d.database}.dump.age`};inventory.set(e.backupKey,e.encryptedSize);return e;
    },
    copyDocument:async d=>{
      const e={...d,kind:'document',encryptedSize:180,backupKey:prefix+`documentos/${randomUUID()}.age`};
      inventory.set(e.backupKey,e.encryptedSize);return e;
    },
    publishManifest:async(manifest,key)=>{validateVault(manifest,key,inventory);published++;},
  };
  return {io,inventory,published:()=>published};
}
test('monthly calendar uses Sao Paulo at UTC month boundary',()=>{
  assert.equal(monthInBrazil(new Date('2027-01-01T01:00:00Z')),'2026-12');
  assert.equal(monthInBrazil(new Date('2027-01-01T04:00:00Z')),'2027-01');
});
test('complete vault holds both banks, empty folders and Unicode paths',async()=>{
  const f=fixture();const result=await createVault(f.io);
  assert.equal(result.manifest.entries.length,4);assert.equal(f.published(),1);
  assert.equal(result.manifest.entries[2].size,0);
  assert.equal(result.manifest.entries[3].key,'Exames/João.pdf');
  assert.ok(result.manifest.entries.every(e=>e.backupKey.startsWith(f.io.prefix)));
});
test('deleting the weekly namespace cannot invalidate monthly object references',async()=>{
  const f=fixture();const result=await createVault(f.io);
  for(const key of f.inventory.keys())if(key.startsWith('documentos/incremental/'))f.inventory.delete(key);
  assert.equal(validateVault(result.manifest,result.manifestKey,f.inventory),result.manifest);
});
test('failed document copy never publishes completion manifest',async()=>{
  const f=fixture();f.io.copyDocument=async()=>{throw Error('copy failed');};
  await assert.rejects(createVault(f.io),/copy failed/);assert.equal(f.published(),0);
});
test('failed bank encryption never publishes completion manifest',async()=>{
  const f=fixture();f.io.archiveDatabase=async()=>{throw Error('encrypt failed');};
  await assert.rejects(createVault(f.io),/encrypt failed/);assert.equal(f.published(),0);
});
test('missing bank or duplicate bank blocks creation',async()=>{
  const f=fixture();f.io.databases[1]={database:'mydoctor'};
  await assert.rejects(createVault(f.io),/dois bancos/);
});
test('incomplete vault is rejected',async()=>{
  const f=fixture();const result=await createVault(f.io);
  f.inventory.delete(result.manifest.entries[0].backupKey);
  assert.throws(()=>validateVault(result.manifest,result.manifestKey,f.inventory),/ausente/);
});
test('wrong encrypted size is rejected',async()=>{
  const f=fixture();const result=await createVault(f.io);
  f.inventory.set(result.manifest.entries[0].backupKey,999);
  assert.throws(()=>validateVault(result.manifest,result.manifestKey,f.inventory),/divergente/);
});
test('monthly manifest cannot reference a weekly backup',async()=>{
  const f=fixture();const result=await createVault(f.io);
  result.manifest.entries[2].backupKey='documentos/incremental/objetos/old.age';
  assert.throws(()=>validateVault(result.manifest,result.manifestKey,f.inventory),/fora do cofre/);
});
test('wrong month prefix is rejected',async()=>{
  const f=fixture();f.io.month='2027-01';await assert.rejects(createVault(f.io),/Prefixo/);
});
test('duplicate physical references or document identities are rejected',async()=>{
  const f=fixture();const result=await createVault(f.io);
  result.manifest.entries.push({...result.manifest.entries[2]});
  assert.throws(()=>validateVault(result.manifest,result.manifestKey,f.inventory),/duplicada/);
});
