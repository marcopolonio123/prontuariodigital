#!/usr/bin/env node
// Independent document snapshots. No source or backup deletion operations.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
let etapa = 'configuração';
const identity = e => JSON.stringify([e.bucket, e.key]);
const signature = e => JSON.stringify([e.bucket,e.key,e.size,e.etag,e.modified]);
const inventorySignature = rows => JSON.stringify(rows.map(signature).sort());
export async function digest(file, algorithm = 'sha256') {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function decryptFile(identity, input, output, binary = 'age') {
  // age 1.1.1 opens -o lazily: empty plaintext otherwise creates no file.
  // Create an exclusive, private output first; still require age exit success
  // and the caller's independent plaintext SHA-256 verification.
  await fs.writeFile(output, '', {mode:0o600,flag:'wx'});
  await exec(binary,['-d','-i',identity,'-o',output,input]);
}

export async function snapshot(io) {
  const before = await io.listSource();
  const ids = new Set(before.map(identity));
  if (ids.size !== before.length) throw new Error('Inventário duplicado.');
  const previous = new Map((io.previous?.entries || []).map(e => [identity(e),e]));
  const remote = await io.inventory();
  const entries = [];
  let copied = 0;
  let reused = 0;
  for (const item of before) {
    const old = previous.get(identity(item));
    const md5 = /^[0-9a-f]{32}$/i.test(item.etag);
    if (md5 && old && signature(old) === signature(item) &&
        /^[0-9a-f]{64}$/.test(old.sha256 || '') &&
        /^documentos\/incremental\/objetos\/[0-9a-f-]+\.age$/.test(old.backupKey || '') &&
        remote.get(old.backupKey) === old.encryptedSize) {
      entries.push(old);
      reused++;
      continue;
    }
    const local = path.join(io.workdir, 'source');
    await io.fetch(item, local);
    if ((await fs.stat(local)).size !== item.size) throw new Error('Tamanho de origem divergente.');
    if (md5 && (await digest(local, 'md5')) !== item.etag.toLowerCase()) {
      throw new Error('Origem alterada durante a leitura.');
    }
    const sha256 = await digest(local);
    const stored = await io.store(local, 'objetos');
    entries.push({...item,sha256,...stored});
    await fs.unlink(local);
    copied++;
  }
  if (inventorySignature(before) !== inventorySignature(await io.listSource())) {
    throw new Error('Documentos mudaram durante a execução; nenhum catálogo foi publicado. Execute novamente.');
  }
  return {format:1,createdAt:new Date().toISOString(),entries,copied,reused};
}

async function main() {
  process.umask(0o077);
  const configDir = '/etc/mydoctor';
  const stateDir = '/var/lib/mydoctor-backup-documentos';
  const sourceConfig = JSON.parse(await fs.readFile(path.join(configDir,'backup-documentos-r2.json'),'utf8'));
  const targetConfig = JSON.parse(await fs.readFile(path.join(configDir,'backup-r2.json'),'utf8'));
  const buckets = ['mydoctor-documentos','mydoctor-homologacao'];
  if (!Array.isArray(sourceConfig.buckets) ||
      !buckets.every(b => sourceConfig.buckets.includes(b))) {
    throw new Error('Configuração dos buckets de documentos divergente.');
  }
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(targetConfig.bucket)) throw new Error('Bucket de backup inválido.');
  etapa = 'carregar SDK S3';
  const require = createRequire('/opt/mydoctor/app/server/package.json');
  const {S3Client,ListObjectsV2Command,GetObjectCommand} = require('@aws-sdk/client-s3');
  const client = new S3Client({
    endpoint:sourceConfig.endpoint,region:sourceConfig.region || 'auto',forcePathStyle:true,
    credentials:{accessKeyId:sourceConfig.accessKeyId,secretAccessKey:sourceConfig.secretAccessKey},
    requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',
  });
  const rclone = (...args) => exec('rclone',[
    '--config',path.join(configDir,'backup-rclone.conf'),...args,'--retries','2',
  ],{maxBuffer:64*1024*1024});
  const root = `r2backup:${targetConfig.bucket}/`;
  await fs.mkdir(stateDir,{recursive:true,mode:0o700});
  await fs.chmod(stateDir,0o700);
  etapa = 'ler estado local';
  const statePath = path.join(stateDir,'current.json');
  let previous;
  try { previous = JSON.parse(await fs.readFile(statePath,'utf8')); }
  catch(error) { if (error.code !== 'ENOENT') throw error; }
  const workdir = await fs.mkdtemp(path.join(tmpdir(),'mydoctor-docs-'));
  await fs.chmod(workdir,0o700);
  try {
    const listSource = async () => {
      etapa = 'listar objetos de origem';
      const rows = [];
      for (const bucket of buckets) {
        let token;
        do {
          const response = await client.send(new ListObjectsV2Command({Bucket:bucket,ContinuationToken:token}));
          for (const object of response.Contents || []) {
            rows.push({bucket,key:object.Key,size:object.Size,
              etag:(object.ETag || '').replaceAll('"',''),
              modified:object.LastModified?.toISOString() || ''});
          }
          if (response.IsTruncated && !response.NextContinuationToken) throw new Error('Inventário incompleto.');
          token = response.IsTruncated ? response.NextContinuationToken : undefined;
        } while (token);
      }
      return rows;
    };
    const store = async (file,kind) => {
      const id = randomUUID();
      const suffix = kind === 'catalogos' ? '.json.age' : '.age';
      const backupKey = `documentos/incremental/${kind}/${id}${suffix}`;
      const encrypted = path.join(workdir,`${id}.age`);
      const downloaded = path.join(workdir,`${id}.download`);
      const recovered = path.join(workdir,`${id}.recovered`);
      try {
        etapa = 'criptografar com age';
        await exec('age',['-R',path.join(configDir,'backup-age.pub'),'-o',encrypted,file]);
        etapa = 'enviar objeto criptografado';
        await rclone('copyto',encrypted,root+backupKey,'--immutable','--s3-no-head');
        etapa = 'recuperar objeto do backup';
        await rclone('copyto',root+backupKey,downloaded);
        etapa = 'verificar cópia criptografada';
        if (await digest(encrypted) !== await digest(downloaded)) throw new Error('Cópia criptografada divergente.');
        etapa = 'descriptografar cópia recuperada';
        await decryptFile(path.join(configDir,'backup-age.key'),downloaded,recovered);
        etapa = 'verificar integridade recuperada';
        if (await digest(file) !== await digest(recovered)) throw new Error('Integridade do backup divergente.');
        return {backupKey,encryptedSize:(await fs.stat(encrypted)).size};
      } finally {
        await Promise.all([encrypted,downloaded,recovered].map(p => fs.rm(p,{force:true})));
      }
    };
    const result = await snapshot({
      workdir,previous,listSource,store,
      inventory:async () => {
        etapa = 'listar objetos de backup';
        const {stdout} = await rclone('lsjson',root,'--recursive','--files-only');
        return new Map(JSON.parse(stdout)
          .filter(o => o.Path.startsWith('documentos/incremental/objetos/'))
          .map(o => [o.Path,o.Size]));
      },
      fetch:async (item,file) => {
        etapa = 'baixar e validar origem';
        const response = await client.send(new GetObjectCommand({Bucket:item.bucket,Key:item.key,IfMatch:`"${item.etag}"`}));
        await pipeline(response.Body,createWriteStream(file,{mode:0o600}));
      },
    });
    const catalog = path.join(workdir,'catalog.json');
    await fs.writeFile(catalog,JSON.stringify(result),{mode:0o600});
    const storedCatalog = await store(catalog,'catalogos');
    const finalState = JSON.stringify({...result,catalogKey:storedCatalog.backupKey});
    const staging = path.join(stateDir,`current-${randomUUID()}.partial`);
    await fs.writeFile(staging,finalState,{mode:0o600});
    await fs.rename(staging,statePath);
    console.log(`Documentos: ${result.copied} copiados; ${result.reused} reutilizados; ${result.entries.length} objetos no catálogo.`);
    console.log(`Catálogo criptografado e recuperado com integridade confirmada: ${storedCatalog.backupKey}`);
  } finally {
    client.destroy();
    await fs.rm(workdir,{recursive:true,force:true});
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    // SDK errors may contain object names. Do not log the full object or request.
    const conhecido = String(error.stderr || '').match(/AccessDenied|NotImplemented|InvalidAccessKeyId|SignatureDoesNotMatch|NoSuchBucket|InvalidArgument|Permission denied|No such file|unknown flag|directory not found/i)?.[0] || '';
    console.error('Etapa:', etapa, '| código:', error.code ?? '-', '| HTTP:', error.$metadata?.httpStatusCode ?? '-', '| categoria:', conhecido || error.name || 'Error');
    console.error(`Backup de documentos falhou (${error.name || 'Error'}). Catálogos anteriores e originais foram preservados.`);
    process.exitCode = 1;
  });
}
