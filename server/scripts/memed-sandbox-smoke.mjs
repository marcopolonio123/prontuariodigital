import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import {memedRouter} from '../dist/memed.js';
import {memedConfig, externalId, sandboxDoctor, sandboxPatient, providerId, providerRecord, createMemedClient} from '../dist/memed-client.js';

const env = {MEMED_ENABLED:'true',MEMED_ENV:'sandbox',MYDOCTOR_ENV:'homologacao',MEMED_API_KEY:'test-key',MEMED_SECRET_KEY:'test-secret',MEMED_PARTNER_PREFIX:'mydoctor-unit-tests',JWT_SECRET:'test-only-secret-with-at-least-32-characters',MEMED_SANDBOX_PRESCRIBER_JSON:JSON.stringify({cpf:'53076220403',registration:'00000',region:'SP',birthDate:'05/09/1972'})};
const config = memedConfig(env);
assert.throws(()=>memedConfig({...env,MEMED_ENV:'production'}));
assert.throws(()=>memedConfig({...env,MYDOCTOR_ENV:'producao'}));
assert.throws(()=>memedConfig({...env,MEMED_ENABLED:'false'}));
assert.throws(()=>memedConfig({...env,JWT_SECRET:'short'}));
assert.throws(()=>memedConfig({...env,MEMED_SANDBOX_PRESCRIBER_JSON:'{}'}));
assert.throws(()=>providerId('../12?token=secret'));
assert.throws(()=>providerRecord({data:{id:1,attributes:{medicos_id:99,paciente:{external_id:'other'}}}},'1','99','patient'));
assert.ok(!JSON.stringify(sandboxDoctor(config,'real-user')).includes('real-user'));
assert.ok(!JSON.stringify(sandboxPatient(config,'real-patient')).includes('real-patient'));
assert.equal(externalId(config,'patient','p'),externalId(config,'patient','p'));
assert.notEqual(externalId(config,'patient','p'),externalId(config,'patient','other'));

let grant=true, medications=true, doctor=true, owner=true, locked=false, deleted=false, foreignPatient=false, foreignDoctor=false, revokeDuringIO=false, creates=0;
let policyEnabled=true;
const records=[];
const db={
  prescriptionProviderConfig:{findUnique:async()=>({version:1,enabled:policyEnabled,automaticFailover:false,providers:[{id:'memed',enabled:true,priority:1},{id:'prescreve',enabled:false,priority:2},{id:'prescri',enabled:false,priority:3}]})},
  practitioner:{findFirst:async()=>doctor?{id:'professional'}:null},
  healthEvent:{findFirst:async({where})=>owner&&where.authoredByUserId==='doctor'&&where.id==='event'?{id:'event',patientId:'patient',status:locked?'final':'draft'}:null},
  accessGrant:{findFirst:async()=>grant?{scope:{version:2,sections:medications?['record','medications']:['record']}}:null},
  memedSandboxRecord:{
    findMany:async()=>records,
    findUnique:async({where})=>records.find(r=>r.userId===where.userId_prescriptionId.userId&&r.prescriptionId===where.userId_prescriptionId.prescriptionId)??null,
    upsert:async({create})=>{if(!records.some(r=>r.userId===create.userId&&r.prescriptionId===create.prescriptionId))records.push(create)},
    updateMany:async({where,data})=>{for(const r of records)if(r.userId===where.userId&&r.prescriptionId===where.prescriptionId)Object.assign(r,data);return{count:1}},
  },
  $queryRawUnsafe:async()=>[],
  $transaction:async fn=>fn(db),
};
const upstream=async(url,options)=>{
  const u=new URL(url);
  assert.equal(u.origin,'https://integrations.api.memed.com.br');
  if(u.pathname.includes('/usuarios')){
    assert.equal(u.searchParams.get('api-key'),'test-key');
    if(options.method==='POST'){creates++;return Response.json({data:{id:'90',attributes:{external_id:externalId(config,'doctor','doctor'),cpf:config.fixture.cpf,token:'provider-token'}}})}
    return new Response('',{status:404});
  }
  assert.equal(options.headers.Authorization,'Bearer provider-token');
  assert.equal(u.searchParams.has('api-key'),false);
  if(revokeDuringIO)grant=false;
  if(deleted)return new Response('',{status:404});
  return Response.json({data:{id:'123',attributes:{medicos_id:foreignDoctor?'99':'90',paciente:{external_id:foreignPatient?'wrong':externalId(config,'patient','patient')},signed:1}}});
};
const app=express();app.use(express.json());app.use('/memed',memedRouter(db,env,upstream));
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}/memed`;
const token=jwt.sign({uid:'doctor'},env.JWT_SECRET),other=jwt.sign({uid:'other'},env.JWT_SECRET);
async function call(path,body,auth=token){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,body:await r.json(),cache:r.headers.get('cache-control')}}
try {
  assert.equal((await call('/status',null,null)).status,401);
  assert.equal((await call('/status')).body.productionEnabled,false);
  assert.match((await call('/status')).cache,/no-store/);
  doctor=false;assert.equal((await call('/consultations/event/session',{acknowledgedSandbox:true})).status,403);doctor=true;
  owner=false;assert.equal((await call('/consultations/event/session',{acknowledgedSandbox:true})).status,404);owner=true;
  locked=true;assert.equal((await call('/consultations/event/session',{acknowledgedSandbox:true})).status,409);locked=false;
  grant=false;assert.equal((await call('/consultations/event/session',{acknowledgedSandbox:true})).status,403);grant=true;
  medications=false;assert.equal((await call('/consultations/event/session',{acknowledgedSandbox:true})).status,403);medications=true;
  assert.equal((await call('/consultations/event/session',{})).status,400);
  policyEnabled=false;assert.equal((await call('/status')).body.enabled,false);assert.equal((await call('/consultations/event/session',{acknowledgedSandbox:true})).status,503);assert.equal(creates,0);policyEnabled=true;
  const session=await call('/consultations/event/session',{acknowledgedSandbox:true});assert.equal(session.status,200);assert.equal(creates,1);
  assert.ok(!JSON.stringify(session.body).includes('test-secret'));assert.equal(session.body.patient.nome,'Paciente Ficticio MyDoctor');
  assert.equal((await call('/consultations/event/session',{acknowledgedSandbox:true})).status,429);
  const event={sessionId:session.body.sessionId,kind:'emitted',prescriptionId:'123'};
  assert.equal((await call('/consultations/event/events',event,other)).status,403);
  foreignPatient=true;assert.equal((await call('/consultations/event/events',event)).status,409);foreignPatient=false;
  foreignDoctor=true;assert.equal((await call('/consultations/event/events',event)).status,409);foreignDoctor=false;
  revokeDuringIO=true;assert.equal((await call('/consultations/event/events',event)).status,403);assert.equal(records.length,0);revokeDuringIO=false;grant=true;
  policyEnabled=false;
  assert.equal((await call('/consultations/event/events',event)).status,200);
  assert.equal((await call('/consultations/event/events',event)).status,200);
  policyEnabled=true;assert.equal(records.length,1);
  assert.equal(records[0].signatureStatus,'unverified','Provider signed flag must not become validated signature');
  assert.equal((await call('/consultations/event/events',{...event,kind:'deleted'})).status,409);
  deleted=true;assert.equal((await call('/consultations/event/events',{...event,kind:'deleted'})).status,200);assert.equal(records[0].status,'deleted');
  assert.equal((await call('/consultations/event/events',{...event,kind:'deleted'})).status,200);
  deleted=false;assert.equal((await call('/consultations/event/events',event)).status,409);
  const leaky=createMemedClient(config,async()=>new Response('secret-key=do-not-display',{status:500}));
  await assert.rejects(()=>leaky.doctor('doctor'),e=>!e.message.includes('do-not-display'));
  console.log('Memed sandbox: production lock, fictitious identities, auth/ownership/grants, post-I/O revocation, linkage, idempotence, deletion and unverified signature passed.');
} finally {server.close();}
