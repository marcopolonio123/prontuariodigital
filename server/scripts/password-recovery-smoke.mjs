import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
if(process.env.NODE_ENV!=='test')throw Error('Use apenas um banco isolado de teste.');
const {prisma:db}=await import('../dist/db.js');
const {passwordRecoveryRouter}=await import('../dist/password-recovery.js');
const {default:v1Module}=await import('../dist/v1.js');
const app=express();app.use(express.json());
const messages=[];let deliveryFailure=false;
app.use('/api/v1',passwordRecoveryRouter(async msg=>{if(deliveryFailure)throw Error('fixture');messages.push(msg)}));
app.use('/api/v1',v1Module.default??v1Module);
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api/v1/auth/password`;
const ids=[];let checks=0;
async function user(){const row=await db.user.create({data:{name:'Recovery fixture',email:randomUUID()+'@recovery.test',passwordHash:await bcrypt.hash('old-fixture-password',10),accountData:{emailConfirmationRequired:true}}});ids.push(row.id);return row;}
async function call(path,body,status){const res=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await res.json();if(status){assert.equal(res.status,status,JSON.stringify(data));checks++;}assert.equal(res.headers.get('cache-control'),'no-store');return {status:res.status,data};}
const request=email=>call('/request',{email},202);
const last=userId=>db.verificationChallenge.findFirst({where:{userId,purpose:'password_reset'},orderBy:{createdAt:'desc'}});
const body=(email,code,password='new-fixture-password')=>({email,code,password,passwordConfirmation:password});
async function resend(u){const challenge=await last(u.id);if(challenge)await db.verificationChallenge.update({where:{id:challenge.id},data:{createdAt:new Date(Date.now()-61000)}});await request(u.email);return messages.at(-1).code;}
try{
  const a=await user(),b=await user();
  const missing=await request('absent-'+randomUUID()+'@recovery.test');assert.equal(messages.length,0);
  const known=await request(a.email.toUpperCase());assert.deepEqual(known.data,missing.data);assert.deepEqual(Object.keys(known.data),['message']);assert.equal(messages.length,1);
  const initial=await last(a.id);assert(initial.expiresAt>Date.now());assert(initial.expiresAt.getTime()-Date.now()<=600000);assert.notEqual(initial.codeHash,messages[0].code);assert(await bcrypt.compare(messages[0].code,initial.codeHash));
  await request(a.email);assert.equal(messages.length,1,'cooldown must not resend');
  await call('/reset',body(b.email,messages[0].code),400);
  await call('/reset',{...body(a.email,messages[0].code),password:'short',passwordConfirmation:'short'},400);
  await call('/reset',{...body(a.email,messages[0].code),passwordConfirmation:'different'},400);
  await call('/reset',body(a.email,messages[0].code,'💚'.repeat(40)),400);
  const wrong=messages[0].code==='000000'?'111111':'000000';
  for(let i=0;i<5;i++)await call('/reset',body(a.email,wrong),400);
  await call('/reset',body(a.email,messages[0].code),400);
  assert.equal((await last(a.id)).attempts,5);
  const code=await resend(a);assert((await db.verificationChallenge.findUnique({where:{id:initial.id}})).consumedAt);
  await call('/reset',body(a.email,messages[0].code),400);
  const challenge=await last(a.id);await db.verificationChallenge.update({where:{id:challenge.id},data:{expiresAt:new Date(Date.now()-1)}});
  await call('/reset',body(a.email,code),400);
  const currentCode=await resend(a);
  await db.verificationChallenge.create({data:{userId:a.id,purpose:'login',channel:'email',destination:a.email,codeHash:await bcrypt.hash('123456',10),expiresAt:new Date(Date.now()+600000)}});
  const race=await Promise.all([call('/reset',body(a.email,currentCode)),call('/reset',body(a.email,currentCode))]);assert.deepEqual(race.map(r=>r.status).sort(),[200,400]);checks++;
  const after=await db.user.findUnique({where:{id:a.id}});assert(after.emailVerifiedAt);assert(await bcrypt.compare('new-fixture-password',after.passwordHash));assert(!await bcrypt.compare('old-fixture-password',after.passwordHash));
  assert.equal(await db.verificationChallenge.count({where:{userId:a.id,consumedAt:null}}),0);
  const login=async(password)=>{const res=await fetch(base.replace('/auth/password','/auth/login/start'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:a.email,password,channel:'email'})});return {status:res.status,data:await res.json()};};
  assert.equal((await login('old-fixture-password')).status,401);
  const started=await login('new-fixture-password');assert.equal(started.status,200);assert(started.data.challengeId);assert.equal(started.data.token,undefined);
  const verified=await fetch(base.replace('/auth/password','/auth/login/verify'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({challengeId:started.data.challengeId,code:started.data.developmentCode})});assert.equal(verified.status,200);assert((await verified.json()).token);
  checks+=3;
  assert(!race.some(r=>'token'in r.data));await call('/reset',body(a.email,currentCode),400);
  await request(b.email);const oldDestination=await last(b.id);await db.verificationChallenge.update({where:{id:oldDestination.id},data:{destination:'different@recovery.test'}});await call('/reset',body(b.email,messages.at(-1).code),400);
  const c=await user();deliveryFailure=true;assert.deepEqual((await request(c.email)).data,missing.data);assert((await last(c.id)).consumedAt);assert.equal((await db.user.findUnique({where:{id:c.id}})).passwordHash,c.passwordHash);deliveryFailure=false;
  for(let i=0;i<11;i++){const result=await call('/request',{email:'rate@recovery.test'});assert.equal(result.status,i<10?202:429);checks++;}
  // Wrong-purpose codes must not be accepted by the reset endpoint.
  const d=await user();await db.verificationChallenge.create({data:{userId:d.id,purpose:'login',channel:'email',destination:d.email,codeHash:await bcrypt.hash('123456',10),expiresAt:new Date(Date.now()+600000)}});await call('/reset',body(d.email,'123456'),400);
  console.log(`Recuperação de senha: ${checks} verificações HTTP; sigilo, hash, validade, bloqueio, reenvio, concorrência e falha de entrega aprovados.`);
}finally{
  await new Promise(r=>server.close(r));await db.user.deleteMany({where:{id:{in:ids}}});await db.$disconnect();
}
