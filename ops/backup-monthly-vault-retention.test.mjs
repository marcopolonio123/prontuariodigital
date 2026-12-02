import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {planVaultRetention} from './backup-monthly-vault.mjs';
function fixture(date='2027-03-01T15:00:00Z'){
  const now=Date.parse(date),rows=[],vaults=[];
  const add=createdAt=>{
    const month=createdAt.slice(0,7),prefix=`cofre/mensal/${month}/${randomUUID()}/`;
    const entries=['mydoctor','mydoctor_teste'].map(database=>({kind:'database',database,
      size:20,sha256:'a'.repeat(64),encryptedSize:200,backupKey:prefix+`bancos/${database}.dump.age`}));
    const key=prefix+'manifesto.json.age';
    const document={format:1,type:'monthly-vault',month,createdAt,entries};
    for(const e of entries)rows.push({Path:e.backupKey,Size:e.encryptedSize,ModTime:createdAt});
    rows.push({Path:key,Size:300,ModTime:createdAt});vaults.push({key,document});
    return key;
  };
  return {now,rows,vaults,add,run(){return planVaultRetention({rows,vaults,now});}};
}
test('first month preserves its only vault and does not claim D-30',()=>{
  const f=fixture();const current=f.add('2027-03-01T14:00:00Z');const p=f.run();
  assert.deepEqual(p.keep,[current]);assert.equal(p.anchor,null);assert.deepEqual(p.files,[]);
});
test('two most recent months remain even when older than 30 days',()=>{
  const f=fixture('2027-03-31T15:00:00Z');const prev=f.add('2027-02-01T15:00:00Z');const current=f.add('2027-03-01T15:00:00Z');
  const p=f.run();assert.ok(p.keep.includes(prev));assert.ok(p.keep.includes(current));assert.equal(p.files.length,0);
});
test('short February preserves third vault to maintain D-30',()=>{
  const f=fixture();const jan=f.add('2027-01-01T15:00:00Z');const feb=f.add('2027-02-01T15:00:00Z');const mar=f.add('2027-03-01T14:00:00Z');
  const p=f.run();assert.equal(p.anchor,jan);assert.equal(p.keep.length,3);assert.deepEqual(p.expired,[]);
});
test('third vault becomes eligible once February reaches 30 days',()=>{
  const f=fixture('2027-03-03T15:00:00Z');const jan=f.add('2027-01-01T15:00:00Z');const feb=f.add('2027-02-01T15:00:00Z');f.add('2027-03-01T15:00:00Z');
  const p=f.run();assert.equal(p.anchor,feb);assert.deepEqual(p.expired,[jan]);assert.equal(p.files.length,3);
});
test('only expired vault namespace can be deleted',()=>{
  const f=fixture('2027-02-02T15:00:00Z');const dec=f.add('2026-12-02T15:00:00Z');f.add('2027-01-02T15:00:00Z');f.add('2027-02-02T14:00:00Z');
  const p=f.run();const prefix=dec.slice(0,-'manifesto.json.age'.length);
  assert.deepEqual(p.expired,[dec]);assert.ok(p.files.every(k=>k.startsWith(prefix)));
});
test('new upload with old creation timestamp gets its own 30-day hold',()=>{
  const f=fixture('2027-02-02T15:00:00Z');const dec=f.add('2026-12-02T15:00:00Z');f.rows[0].ModTime='2027-02-02T14:00:00Z';
  f.add('2027-01-02T15:00:00Z');f.add('2027-02-02T14:00:00Z');
  assert.ok(f.run().keep.includes(dec));assert.equal(f.run().expired.length,0);
});
test('missing current-month vault blocks cleanup',()=>{
  const f=fixture();f.add('2027-01-01T15:00:00Z');f.add('2027-02-01T15:00:00Z');
  assert.throws(()=>f.run(),/mês atual/);
});
test('missing or corrupted reference blocks cleanup',()=>{
  const f=fixture();f.add('2027-03-01T14:00:00Z');f.rows[0].Size++;
  assert.throws(()=>f.run(),/ausente ou com tamanho divergente/);
});
test('unknown unrelated objects are never deletion targets',()=>{
  const f=fixture();f.add('2027-03-01T14:00:00Z');
  const orphan=`cofre/mensal/2026-01/${randomUUID()}/documentos/${randomUUID()}.age`;
  f.rows.push({Path:orphan,Size:100,ModTime:'2026-01-01T15:00:00Z'});
  assert.ok(!f.run().files.includes(orphan));
});
test('weekly objects cannot enter the monthly deletion plan',()=>{
  const f=fixture();f.add('2027-03-01T14:00:00Z');
  f.rows.push({Path:'documentos/incremental/objetos/a.age',Size:100,ModTime:'2027-01-01T15:00:00Z'});
  assert.throws(()=>f.run(),/fora do cofre/);
});
test('incomplete inventory of manifests blocks cleanup',()=>{
  const f=fixture();f.add('2027-02-01T15:00:00Z');f.add('2027-03-01T14:00:00Z');f.vaults.shift();
  assert.throws(()=>f.run(),/manifestos incompleto/);
});
test('invalid date, future time or duplicated inventory blocks cleanup',()=>{
  const f=fixture();f.add('2027-03-01T14:00:00Z');
  f.rows[0].ModTime='invalid';assert.throws(()=>f.run(),/Data/);
  f.rows[0].ModTime='2027-03-02T15:00:00Z';assert.throws(()=>f.run(),/Data/);
  f.rows[0].ModTime='2027-03-01T14:00:00Z';f.rows.push({...f.rows[0]});
  assert.throws(()=>f.run(),/duplicado/);
});
test('duplicate vaults for the latest month do not replace previous-month protection',()=>{
  const f=fixture();const feb=f.add('2027-02-01T15:00:00Z');
  f.add('2027-03-01T13:00:00Z');f.add('2027-03-01T14:00:00Z');
  assert.ok(f.run().keep.includes(feb));assert.equal(f.run().files.length,0);
});
test('all planned vaults older than 30 days and none is the D-30 anchor',()=>{
  const f=fixture('2027-07-01T15:00:00Z');
  for(let m=1;m<=7;m++)f.add(`2027-${String(m).padStart(2,'0')}-01T14:00:00Z`);
  const p=f.run();
  for(const key of p.expired){
    const v=f.vaults.find(v=>v.key===key);
    assert.ok(f.now-Date.parse(v.document.createdAt)>=30*86400_000);
    assert.notEqual(key,p.anchor);
  }
  assert.ok(p.keep.length>=2);
});
