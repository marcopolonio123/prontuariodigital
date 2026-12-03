const {PGlite}=await import(process.env.PGLITE_MODULE??'@electric-sql/pglite');
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const db=new PGlite();
try{
 const sql=await readFile(new URL('../prisma/migrations-managed/20261203-prescription-provider-settings.sql',import.meta.url),'utf8');
 await db.exec(sql);await db.exec(sql);
 let row=(await db.query('SELECT * FROM "PrescriptionProviderConfig"')).rows[0];
 assert.equal(row.enabled,false);assert.equal(row.version,1);assert.equal(row.providers[0].id,'memed');
 await db.query('UPDATE "PrescriptionProviderConfig" SET enabled=true,version=2 WHERE id=\'prescriptions\' AND version=1');
 await db.exec(sql);row=(await db.query('SELECT * FROM "PrescriptionProviderConfig"')).rows[0];assert.equal(row.enabled,true);assert.equal(row.version,2,'Reapplying migration must preserve settings');
 const stale=await db.query('UPDATE "PrescriptionProviderConfig" SET enabled=false WHERE id=\'prescriptions\' AND version=1');assert.equal(stale.affectedRows,0);
 const insert='INSERT INTO "PrescriptionProviderRevision"(id,"configId","actorId","actorName",version,snapshot) VALUES($1,$2,$3,$4,$5,$6)';
 await db.query(insert,['first','prescriptions','admin','Administrador',2,JSON.stringify({enabled:true})]);
 await assert.rejects(db.query(insert,['duplicate','prescriptions','admin','Administrador',2,'{}']),e=>e.code==='23505');
 await assert.rejects(db.query(insert,['missing','other','admin','Administrador',3,'{}']),e=>e.code==='23503');
 await assert.rejects(db.exec('DELETE FROM "PrescriptionProviderConfig"'),e=>['23503','23001'].includes(e.code));
 await assert.rejects(db.exec('UPDATE "PrescriptionProviderConfig" SET providers=\'[]\''),e=>e.code==='23514');
 await assert.rejects(db.exec('UPDATE "PrescriptionProviderConfig" SET version=0'),e=>e.code==='23514');
 console.log('Provider settings PostgreSQL/PGlite migration: default-off, preservation, version conflict, audit uniqueness/FK and checks passed.');
}finally{await db.close()}
