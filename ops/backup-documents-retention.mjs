#!/usr/bin/env node
// Run under /run/mydoctor-backup.lock. Dry-run unless --apply is specified.
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
async function decryptFile(identity,input,output) {
  // Keep compatibility with age 1.1.1 empty-output behavior.
  await fs.writeFile(output,'',{mode:0o600,flag:'wx'});
  await exec('age',['-d','-i',identity,'-o',output,input]);
}
const BASE = 'documentos/incremental/';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CATALOG = new RegExp(`^${BASE}catalogos/${UUID}\\.json\\.age$`);
const OBJECT = new RegExp(`^${BASE}objetos/${UUID}\\.age$`);
const BUCKETS = new Set(['mydoctor-documentos','mydoctor-homologacao']);
const checked = (ok, message) => { if (!ok) throw new Error(message); };
const time = value => {
  const n = Date.parse(value);
  checked(typeof value === 'string' && Number.isFinite(n),'Data inválida.');
  return n;
};

export function planRetention({rows,catalogs,current,now=Date.now()}) {
  const limit = now - 7*86400_000;
  const inventory = new Map();
  for (const row of rows) {
    checked(!inventory.has(row.Path),'Objeto duplicado no inventário.');
    checked(CATALOG.test(row.Path) || OBJECT.test(row.Path),'Objeto inesperado no prefixo incremental.');
    checked(Number.isSafeInteger(row.Size) && row.Size >= 0,'Tamanho inválido.');
    checked(time(row.ModTime) <= now + 300_000,'Data futura no inventário.');
    inventory.set(row.Path,row);
  }
  checked(catalogs.length > 0,'Nenhum catálogo recuperável.');
  const byKey = new Map();
  for (const {key,document} of catalogs) {
    checked(CATALOG.test(key) && inventory.has(key) && !byKey.has(key),'Catálogo ausente ou duplicado.');
    checked(document.format === 1 && Array.isArray(document.entries),'Formato de catálogo inválido.');
    checked(time(document.createdAt) <= now + 300_000,'Data futura no catálogo.');
    const identities = new Set();
    for (const e of document.entries) {
      checked(BUCKETS.has(e.bucket) && typeof e.key === 'string' && e.key.length > 0,'Origem inválida.');
      const id = JSON.stringify([e.bucket,e.key]);
      checked(!identities.has(id),'Entrada duplicada no catálogo.');identities.add(id);
      checked(OBJECT.test(e.backupKey) && /^[0-9a-f]{64}$/.test(e.sha256),'Referência inválida.');
      checked(Number.isSafeInteger(e.size) && e.size >= 0 &&
        Number.isSafeInteger(e.encryptedSize) && e.encryptedSize > 0,'Tamanho de referência inválido.');
    }
    byKey.set(key,document);
  }
  checked([...inventory.keys()].filter(k=>CATALOG.test(k)).length === catalogs.length,'Inventário de catálogos incompleto.');
  checked(current && byKey.has(current.catalogKey),'Estado local sem catálogo remoto correspondente.');
  checked(JSON.stringify(current.entries) === JSON.stringify(byKey.get(current.catalogKey).entries),
    'Estado local divergente do catálogo remoto.');
  checked(time(byKey.get(current.catalogKey).createdAt) >= now - 36*3600_000,
    'Backup recente necessário antes da limpeza.');
  const newest = [...catalogs].sort((a,b)=>time(b.document.createdAt)-time(a.document.createdAt))[0].key;
  const keep = new Set([newest,current.catalogKey]);
  const expired = [];
  for (const {key,document} of catalogs) {
    if (time(document.createdAt) >= limit || time(inventory.get(key).ModTime) >= limit || keep.has(key)) {
      keep.add(key);
    } else expired.push(key);
  }
  const referenced = new Set();
  for (const key of keep) {
    for (const e of byKey.get(key).entries) {
      checked(inventory.get(e.backupKey)?.Size === e.encryptedSize,'Objeto necessário ausente ou com tamanho divergente.');
      referenced.add(e.backupKey);
    }
  }
  const obsolete = [...inventory.values()].filter(r=>OBJECT.test(r.Path) &&
    !referenced.has(r.Path) && time(r.ModTime) < limit).map(r=>r.Path);
  return {expired,obsolete,retained:keep.size,referenced:referenced.size,
    removableBytes:[...expired,...obsolete].reduce((sum,key)=>sum+inventory.get(key).Size,0)};
}

let stage = 'configuração';
async function main() {
  checked(process.argv.slice(2).every(a=>a==='--apply'),'Argumento inválido.');
  process.umask(0o077);
  const configDir = '/etc/mydoctor';
  const {bucket} = JSON.parse(await fs.readFile(path.join(configDir,'backup-r2.json'),'utf8'));
  checked(typeof bucket === 'string' && /^[a-z0-9][a-z0-9.-]*$/.test(bucket),'Bucket inválido.');
  const root = `r2backup:${bucket}/`;
  const rclone = (...args) => exec('rclone',[
    '--config',path.join(configDir,'backup-rclone.conf'),...args,'--retries','2',
  ],{maxBuffer:64*1024*1024});
  const list = async () => {
    const {stdout} = await rclone('lsjson',root,'--recursive','--files-only');
    return JSON.parse(stdout).filter(r=>r.Path.startsWith(BASE));
  };
  const fingerprint = rows => JSON.stringify(rows.map(r=>JSON.stringify([r.Path,r.Size,r.ModTime])).sort());
  stage = 'inventário remoto';
  const rows = await list();
  const current = JSON.parse(await fs.readFile('/var/lib/mydoctor-backup-documentos/current.json','utf8'));
  const dir = await fs.mkdtemp(path.join(tmpdir(),'mydoctor-retention-'));
  await fs.chmod(dir,0o700);
  try {
    stage = 'recuperar e descriptografar catálogos';
    const catalogs = [];
    for (const row of rows.filter(r=>CATALOG.test(r.Path))) {
      const encrypted = path.join(dir,'catalog.age');
      const plaintext = path.join(dir,'catalog.json');
      await rclone('copyto',root+row.Path,encrypted);
      await decryptFile(path.join(configDir,'backup-age.key'),encrypted,plaintext);
      catalogs.push({key:row.Path,document:JSON.parse(await fs.readFile(plaintext,'utf8'))});
      await fs.unlink(encrypted);await fs.unlink(plaintext);
    }
    stage = 'validar referências e janela de sete dias';
    const plan = planRetention({rows,catalogs,current});
    console.log(`Catálogos preservados: ${plan.retained}; versões de documentos protegidas: ${plan.referenced}.`);
    console.log(`Elegíveis: ${plan.expired.length} catálogos antigos; ${plan.obsolete.length} objetos sem referência; ${plan.removableBytes} bytes.`);
    if (!process.argv.includes('--apply')) {
      console.log('SIMULAÇÃO concluída. Nenhum objeto foi excluído.');
      return;
    }
    stage = 'revalidar inventário antes da limpeza';
    checked(fingerprint(rows) === fingerprint(await list()),'Inventário mudou; nenhuma exclusão iniciada.');
    // Remove old catalogs first. If a deletion fails, do not start object GC.
    stage = 'remover catálogos expirados';
    for (const key of plan.expired) await rclone('deletefile',root+key);
    stage = 'remover somente versões sem referência';
    for (const key of plan.obsolete) await rclone('deletefile',root+key);
    console.log('Retenção de sete dias aplicada aos backups incrementais de documentos.');
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error=>{
    // Our validation messages have no source filenames or credentials.
    const details = error.constructor === Error && !error.code && !error.stderr ? error.message : (error.code || error.name);
    console.error(`Retenção interrompida. Etapa: ${stage}. Motivo: ${details}`);
    process.exitCode=1;
  });
}
