import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { planRetention } from './backup-documents-retention.mjs';
const now = Date.parse('2026-12-20T12:00:00Z');
const date = days => new Date(now-days*86400_000).toISOString();
function fixture() {
  const rows=[], catalogs=[];
  const object=(days=10)=>{
    const backupKey=`documentos/incremental/objetos/${randomUUID()}.age`;
    rows.push({Path:backupKey,Size:200,ModTime:date(days)});
    return {bucket:'mydoctor-documentos',key:'pasta/arquivo.pdf',size:50,
      sha256:'a'.repeat(64),backupKey,encryptedSize:200};
  };
  const catalog=(entries,days=0,uploadedDays=days)=>{
    const key=`documentos/incremental/catalogos/${randomUUID()}.json.age`;
    rows.push({Path:key,Size:300,ModTime:date(uploadedDays)});
    const document={format:1,createdAt:date(days),entries};
    catalogs.push({key,document});return {catalogKey:key,...document};
  };
  return {rows,catalogs,object,catalog,run(current){return planRetention({rows,catalogs,current,now});}};
}
test('old baseline objects referenced by current catalog are retained',()=>{
  const f=fixture();const obj=f.object(100);const current=f.catalog([obj]);
  assert.deepEqual(f.run(current).obsolete,[]);
});
test('old unreferenced versions expire, new orphans remain protected',()=>{
  const f=fixture();const expired=f.object(10);f.object(1);const current=f.catalog([]);
  assert.deepEqual(f.run(current).obsolete,[expired.backupKey]);
});
test('expired catalog and exclusive version eligible, shared baseline protected',()=>{
  const f=fixture();const shared=f.object(30),old=f.object(10);old.key='old.pdf';
  const oldCatalog=f.catalog([shared,old],10);const current=f.catalog([shared]);
  const plan=f.run(current);
  assert.deepEqual(plan.expired,[oldCatalog.catalogKey]);
  assert.deepEqual(plan.obsolete,[old.backupKey]);
});
test('every retained historical catalog protects its versions',()=>{
  const f=fixture();const oldVersion=f.object(40);f.catalog([oldVersion],6);
  const current=f.catalog([]);assert.deepEqual(f.run(current).obsolete,[]);
});
test('recent upload of an old catalog is conservatively retained',()=>{
  const f=fixture();const obj=f.object(40);f.catalog([obj],20,1);const current=f.catalog([]);
  const plan=f.run(current);assert.equal(plan.expired.length,0);assert.equal(plan.obsolete.length,0);
});
test('initial archive or unrelated prefix cannot be deleted',()=>{
  const f=fixture();const current=f.catalog([]);
  f.rows.push({Path:'documentos/inicial/backup.age',Size:1,ModTime:date(30)});
  assert.throws(()=>f.run(current),/inesperado/);
});
test('missing referenced object aborts all cleanup',()=>{
  const f=fixture();const obj=f.object();const current=f.catalog([obj]);f.rows.shift();
  assert.throws(()=>f.run(current),/necessário ausente/);
});
test('size mismatch aborts all cleanup',()=>{
  const f=fixture();const obj=f.object();const current=f.catalog([obj]);f.rows[0].Size++;
  assert.throws(()=>f.run(current),/tamanho divergente/);
});
test('missing or divergent local catalog state aborts',()=>{
  const f=fixture();const current=f.catalog([]);
  assert.throws(()=>f.run({...current,catalogKey:'missing'}),/sem catálogo/);
  assert.throws(()=>f.run({...current,entries:[{}]}),/divergente/);
});
test('stale current backup blocks cleanup even when its catalog is newest',()=>{
  const f=fixture();const current=f.catalog([],2);assert.throws(()=>f.run(current),/recente necessário/);
});
test('invalid catalog, dates or duplicate inventory abort',()=>{
  const f=fixture();const current=f.catalog([]);f.rows.push({...f.rows[0]});
  assert.throws(()=>f.run(current),/duplicado/);
  f.rows.pop();f.rows[0].ModTime='invalid';assert.throws(()=>f.run(current),/Data inválida/);
  f.rows[0].ModTime=date(0);f.catalogs[0].document.format=2;
  assert.throws(()=>f.run(current),/Formato/);
});
test('exact seven-day boundary is retained',()=>{
  const f=fixture();const obj=f.object(7);f.catalog([obj],7);const current=f.catalog([]);
  const plan=f.run(current);assert.equal(plan.expired.length,0);assert.equal(plan.obsolete.length,0);
});
test('future catalog or object dates abort',()=>{
  const f=fixture();const current=f.catalog([]);f.rows[0].ModTime=date(-1);
  assert.throws(()=>f.run(current),/futura/);
});
