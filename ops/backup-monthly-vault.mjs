#!/usr/bin/env node
// Independent monthly copies. This script never deletes weekly or vault data.
import { createHash,randomUUID } from 'node:crypto';
import { createReadStream,promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const BANKS = ['mydoctor','mydoctor_teste'];
const SOURCE_BUCKETS = new Set(['mydoctor-documentos','mydoctor-homologacao']);
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const check = (condition,message) => { if(!condition) throw Error(message); };
export const monthInBrazil = date => {
  const parts = new Intl.DateTimeFormat('en-US',{
    timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',
  }).formatToParts(date);
  return `${parts.find(p=>p.type==='year').value}-${parts.find(p=>p.type==='month').value}`;
};
async function hash(file) {
  const h=createHash('sha256');for await(const b of createReadStream(file))h.update(b);
  return h.digest('hex');
}
function validateEntry(e,prefix) {
  check(typeof e.backupKey==='string' && e.backupKey.startsWith(prefix),'Referência fora do cofre mensal.');
  const relative=e.backupKey.slice(prefix.length);
  check(new RegExp(`^(bancos/(mydoctor|mydoctor_teste)\\.dump|documentos/${UUID})\\.age$`).test(relative),'Caminho inválido no cofre.');
  check(/^[0-9a-f]{64}$/.test(e.sha256) && Number.isSafeInteger(e.size) && e.size>=0 &&
    Number.isSafeInteger(e.encryptedSize) && e.encryptedSize>0,'Integridade de referência inválida.');
  if(e.kind==='document')check(SOURCE_BUCKETS.has(e.bucket) && typeof e.key==='string' && e.key.length>0,'Origem de documento inválida.');
  else check(e.kind==='database' && BANKS.includes(e.database) && relative===`bancos/${e.database}.dump.age`,'Banco inválido.');
}
export function validateVault(document,manifestKey,inventory) {
  const match=new RegExp(`^(cofre/mensal/(\\d{4}-\\d{2})/${UUID}/)manifesto\\.json\\.age$`).exec(manifestKey);
  check(match && document.format===1 && document.type==='monthly-vault' &&
    document.month===match[2] && Array.isArray(document.entries),'Manifesto mensal inválido.');
  const seen=new Set();const banks=new Set();const identities=new Set();
  check(Number.isFinite(Date.parse(document.createdAt)),'Data do manifesto inválida.');
  for(const entry of document.entries){
    validateEntry(entry,match[1]);
    check(!seen.has(entry.backupKey),'Referência mensal duplicada.');seen.add(entry.backupKey);
    check(inventory.get(entry.backupKey)===entry.encryptedSize,'Objeto do cofre ausente ou com tamanho divergente.');
    if(entry.kind==='database')banks.add(entry.database);
    else {
      const id=JSON.stringify([entry.bucket,entry.key]);
      check(!identities.has(id),'Documento mensal duplicado.');identities.add(id);
    }
  }
  check(banks.size===2 && document.entries.filter(e=>e.kind==='database').length===2,'Cofre sem os dois bancos.');
  return document;
}
export async function createVault(io) {
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(io.month),'Mês inválido.');
  check(new RegExp(`^cofre/mensal/${io.month}/${UUID}/$`).test(io.prefix),'Prefixo mensal inválido.');
  check(io.databases.length===2 && new Set(io.databases.map(d=>d.database)).size===2 &&
    io.databases.every(d=>BANKS.includes(d.database)),'São necessários os dois bancos.');
  const entries=[];
  for(const database of io.databases)entries.push(await io.archiveDatabase(database));
  for(const document of io.documents)entries.push(await io.copyDocument(document));
  const manifest={format:1,type:'monthly-vault',month:io.month,createdAt:new Date().toISOString(),
    sourceCatalog:io.sourceCatalog,entries};
  const manifestKey=io.prefix+'manifesto.json.age';
  for(const e of entries)validateEntry(e,io.prefix);
  await io.publishManifest(manifest,manifestKey);
  return {manifest,manifestKey};
}

let stage='configuração';
async function main(){
  check(process.argv.length===2,'Este comando não aceita argumentos.');
  process.umask(0o077);
  const config='/etc/mydoctor';
  const {bucket}=JSON.parse(await fs.readFile(path.join(config,'backup-r2.json'),'utf8'));
  check(typeof bucket==='string' && /^[a-z0-9][a-z0-9.-]*$/.test(bucket),'Bucket inválido.');
  const root=`r2backup:${bucket}/`;
  const rclone=(...args)=>exec('rclone',['--config',path.join(config,'backup-rclone.conf'),...args,'--retries','2'],{maxBuffer:64*1024*1024});
  const list=async()=>{
    const {stdout}=await rclone('lsjson',root,'--recursive','--files-only');
    return new Map(JSON.parse(stdout).map(r=>[r.Path,r.Size]));
  };
  const workdir=await fs.mkdtemp(path.join(tmpdir(),'mydoctor-cofre-'));
  await fs.chmod(workdir,0o700);
  async function decrypt(input,output){
    await fs.writeFile(output,'',{mode:0o600,flag:'wx'});
    await exec('age',['-d','-i',path.join(config,'backup-age.key'),'-o',output,input]);
  }
  async function recover(remote){
    const id=randomUUID();const encrypted=path.join(workdir,id+'.age');const recovered=path.join(workdir,id+'.plain');
    await rclone('copyto',root+remote,encrypted);
    await decrypt(encrypted,recovered);
    await fs.unlink(encrypted);return recovered;
  }
  async function verify(remote,expectedHash,expectedSize){
    const recovered=await recover(remote);
    check((await fs.stat(recovered)).size===expectedSize && await hash(recovered)===expectedHash,'Integridade do cofre divergente.');
    await fs.unlink(recovered);
  }
  async function upload(file,key){
    const plaintextSize=(await fs.stat(file)).size;const sha256=await hash(file);
    const encrypted=path.join(workdir,randomUUID()+'.age');
    try{
      await exec('age',['-R',path.join(config,'backup-age.pub'),'-o',encrypted,file]);
      await rclone('copyto',encrypted,root+key,'--immutable','--s3-no-head');
      await verify(key,sha256,plaintextSize);
      return {backupKey:key,size:plaintextSize,sha256,encryptedSize:(await fs.stat(encrypted)).size};
    }finally{await fs.rm(encrypted,{force:true});}
  }
  try{
    const month=monthInBrazil(new Date());
    stage='verificar cofre mensal existente';
    const inventory=await list();
    const marker=new RegExp(`^cofre/mensal/${month}/${UUID}/manifesto\\.json\\.age$`);
    const existing=[...inventory.keys()].filter(k=>marker.test(k));
    for(const key of existing){
      // Corruption is an error, not permission to replace or delete the vault.
      const local=await recover(key);
      const document=JSON.parse(await fs.readFile(local,'utf8'));await fs.unlink(local);
      validateVault(document,key,inventory);
    }
    if(existing.length){
      console.log(`Cofre mensal ${month} já existe; manifesto recuperado e referências conferidas. Nenhuma nova cópia mensal criada.`);
      return;
    }
    stage='validar fontes recentes';
    const state=JSON.parse(await fs.readFile('/var/lib/mydoctor-backup-documentos/current.json','utf8'));
    const recent=value=>{
      const n=Date.parse(value);return Number.isFinite(n) && n>=Date.now()-36*3600_000 && n<=Date.now()+300_000;
    };
    check(state.format===1 && Array.isArray(state.entries) && recent(state.createdAt),'Backup recente dos documentos necessário.');
    check(/^documentos\/incremental\/catalogos\/[0-9a-f-]+\.json\.age$/.test(state.catalogKey),'Catálogo de origem inválido.');
    const catalogLocal=await recover(state.catalogKey);
    const catalog=JSON.parse(await fs.readFile(catalogLocal,'utf8'));await fs.unlink(catalogLocal);
    check(catalog.format===1 && JSON.stringify(catalog.entries)===JSON.stringify(state.entries),'Catálogo remoto divergente do estado local.');
    const sourceIds=new Set();
    for(const e of state.entries){
      check(SOURCE_BUCKETS.has(e.bucket) && typeof e.key==='string' && e.key.length>0 &&
        /^documentos\/incremental\/objetos\/[0-9a-f-]+\.age$/.test(e.backupKey) &&
        /^[0-9a-f]{64}$/.test(e.sha256) && Number.isSafeInteger(e.size) && e.size>=0 &&
        inventory.get(e.backupKey)===e.encryptedSize,'Objeto de origem inválido ou ausente.');
      const id=JSON.stringify([e.bucket,e.key]);check(!sourceIds.has(id),'Origem duplicada.');sourceIds.add(id);
    }
    const folder='/var/backups/mydoctor';
    const files=await fs.readdir(folder);const databases=[];
    for(const database of BANKS){
      const pattern=new RegExp(`^automatico-${database}-(\\d{8}T\\d{6}Z)\\.dump$`);
      const name=files.filter(f=>pattern.test(f)).sort().at(-1);
      check(name,'Backup de banco não encontrado.');
      const stamp=pattern.exec(name)[1];
      const iso=stamp.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,'$1-$2-$3T$4:$5:$6Z');
      check(recent(iso),'Backup recente dos bancos necessário.');
      const file=path.join(folder,name);const stat=await fs.lstat(file);
      check(stat.isFile() && !stat.isSymbolicLink(),'Arquivo de banco inválido.');
      await exec('/usr/bin/pg_restore',['--list',file],{maxBuffer:16*1024*1024});
      databases.push({database,file,originalName:name});
    }
    const prefix=`cofre/mensal/${month}/${randomUUID()}/`;
    const {manifestKey}=await createVault({month,prefix,sourceCatalog:state.catalogKey,documents:state.entries,databases,
      archiveDatabase:async d=>{
        stage='criptografar e verificar bancos do cofre';
        return {kind:'database',database:d.database,originalName:d.originalName,
          ...await upload(d.file,prefix+`bancos/${d.database}.dump.age`)};
      },
      copyDocument:async e=>{
        stage='copiar e verificar documentos independentes';
        const backupKey=prefix+`documentos/${randomUUID()}.age`;
        await rclone('copyto',root+e.backupKey,root+backupKey,'--immutable','--s3-no-head');
        await verify(backupKey,e.sha256,e.size);
        return {kind:'document',bucket:e.bucket,key:e.key,size:e.size,sha256:e.sha256,
          encryptedSize:e.encryptedSize,backupKey};
      },
      publishManifest:async(document,key)=>{
        stage='publicar manifesto mensal completo';
        validateVault(document,key,await list());
        const local=path.join(workdir,'manifest.json');await fs.writeFile(local,JSON.stringify(document),{mode:0o600});
        await upload(local,key);
      },
    });
    console.log(`Cofre mensal ${month} criado e recuperado com integridade confirmada: 2 bancos; ${state.entries.length} objetos de documentos.`);
    console.log(`Manifesto: ${manifestKey}`);
    console.log('Cópia independente da rotação de sete dias. Nenhum cofre mensal foi excluído.');
  }finally{await fs.rm(workdir,{recursive:true,force:true});}
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{
    const detail=error.constructor===Error && !error.code && !error.stderr ? error.message : (error.code||error.name);
    console.error(`Cofre mensal interrompido. Etapa: ${stage}. Motivo: ${detail}`);
    process.exitCode=1;
  });
}
