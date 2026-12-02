// Applies only this additive migration; does not replay legacy quota patches.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {Client}=require('pg');
async function main(){
  if(!process.env.DATABASE_URL)throw Error('DATABASE_URL ausente.');
  const client=new Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:10000});
  await client.connect();
  try{
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='30s'");
    await client.query('SELECT pg_advisory_xact_lock(734829105)');
    await client.query('CREATE TABLE IF NOT EXISTS "_MyDoctorSchemaMigration" (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT now())');
    for(const name of ['20261202-storage-plan-prices.sql','20261202-storage-plans-catalog.sql']){
    const sql=fs.readFileSync(path.join(__dirname,'../prisma/migrations-managed',name),'utf8');
    const checksum=crypto.createHash('sha256').update(sql).digest('hex');
    const applied=await client.query('SELECT checksum FROM "_MyDoctorSchemaMigration" WHERE name=$1',[name]);
    if(applied.rows.length){if(applied.rows[0].checksum!==checksum)throw Error('Checksum da migração divergente.');}
    else{await client.query(sql);await client.query('INSERT INTO "_MyDoctorSchemaMigration"(name,checksum) VALUES($1,$2)',[name,checksum]);}
    }
    await client.query('COMMIT');
    console.log('Planos e preços separados. Valores e vigências existentes preservados.');
  }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{await client.end();}
}
main().catch(e=>{console.error('Migração de preços falhou:',e.code??e.name);process.exitCode=1;});
