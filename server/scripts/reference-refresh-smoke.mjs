import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { searchMedicationCatalog } from '../dist/medication-catalog.js';
import { listPharmacyPopular } from '../dist/pharmacy-popular.js';
import { refreshCnesReferences } from '../dist/reference-refresh.js';
import { sendOperationalNotice } from '../dist/email.js';
const temp = await mkdtemp(path.join(tmpdir(),'reference-refresh-test-'));
const originalDir = process.env.MYDOCTOR_REFERENCE_DIR;
try {
  async function release(name, product) {
    const dir = path.join(temp,name); await mkdir(dir);
    await writeFile(path.join(dir,'anvisa-medications.json.gz'),gzipSync(JSON.stringify({importedOn:'2026-12-04',items:[['123456789',product,'Ingredient']]})));
    await writeFile(path.join(dir,'pharmacy-popular.json.gz'),gzipSync(JSON.stringify({edition:'2026-12-04',cmedEdition:'2026-12-04',items:[['1234567890123',product,'123456789',null,null]]})));
    return dir;
  }
  const a = await release('a','Produto anterior'); const b = await release('b','Produto atualizado');
  await symlink(a,path.join(temp,'current')); process.env.MYDOCTOR_REFERENCE_DIR=path.join(temp,'current');
  assert.equal(searchMedicationCatalog('Produto').items[0].name,'Produto anterior');
  assert.equal(listPharmacyPopular('',1,'asc').items[0].product,'Produto anterior');
  await symlink(b,path.join(temp,'next')); await rename(path.join(temp,'next'),path.join(temp,'current'));
  assert.equal(searchMedicationCatalog('Produto').items[0].name,'Produto atualizado');
  assert.equal(listPharmacyPopular('',1,'asc').items[0].product,'Produto atualizado');
  let batches=0, organizationUpdates=0;
  const tx={organizationIdentifier:{updateMany:async()=>({count:1})},organization:{update:async()=>{organizationUpdates++}}};
  const db={organizationIdentifier:{findMany:async()=>batches++?[]:[{id:'i1',value:'0012345',organizationId:'o1'}]},$transaction:async callback=>callback(tx)};
  const source={codigo_cnes:12345,nome_fantasia:'Hospital fictício',endereco_estabelecimento:'Rua',numero_estabelecimento:'12',codigo_cep_estabelecimento:'01001000',codigo_uf:35,codigo_municipio:355030,codigo_tipo_unidade:5};
  const transport=async url=>Response.json(url.includes('viacep')?{cep:'01001-000',localidade:'São Paulo',uf:'SP',ibge:'3550308'}:source);
  assert.deepEqual(await refreshCnesReferences(db,transport),{checked:1,updated:1}); assert.equal(organizationUpdates,1);
  batches=0;let invalidated=0;db.organizationIdentifier.updateMany=async()=>{invalidated++};
  await assert.rejects(refreshCnesReferences(db,async()=>new Response('',{status:404})),/incomplete/); assert.equal(invalidated,1);assert.equal(organizationUpdates,1);
  const oldFetch=globalThis.fetch,oldKey=process.env.RESEND_API_KEY,oldFrom=process.env.RESEND_FROM;
  try {process.env.RESEND_API_KEY='mock';process.env.RESEND_FROM='test@example.com';let message;
    globalThis.fetch=async(url,opts)=>{message=JSON.parse(opts.body);return Response.json({id:'test'})};
    await sendOperationalNotice({to:'alerts@example.com',subject:'Teste',text:'Mensagem sem dados de pacientes'});
    assert.deepEqual(message.to,['alerts@example.com']);assert.equal(message.tags[0].value,'reference_refresh');
  } finally {globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.RESEND_API_KEY;else process.env.RESEND_API_KEY=oldKey;if(oldFrom===undefined)delete process.env.RESEND_FROM;else process.env.RESEND_FROM=oldFrom;}
  console.log('PASS: hot reload dos dois catálogos, conferência CNES e alerta simulado sem envio real.');
} finally {if(originalDir===undefined)delete process.env.MYDOCTOR_REFERENCE_DIR;else process.env.MYDOCTOR_REFERENCE_DIR=originalDir;await rm(temp,{recursive:true,force:true})}
