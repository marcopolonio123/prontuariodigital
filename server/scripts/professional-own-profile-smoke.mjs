import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
process.env.DATABASE_URL='postgresql://test:test@127.0.0.1:1/unused';
process.env.JWT_SECRET='own-profile-tests-only-with-32-characters';
process.env.MYDOCTOR_ADMIN_EMAILS='admin@test.invalid,other@test.invalid';
const {prisma:db}=await import('../dist/db.js');
const module=await import('../dist/professional-admin.js');const router=module.default.default??module.default;
let current={id:'professional',userId:'admin-user',name:'Administrador medico',profession:'Medico',specialty:'Clinica',verificationStatus:'pending',active:true,updatedAt:new Date('2026-12-03T12:00:00Z'),user:{email:'admin@test.invalid',identityDocument:null},registrations:[{id:'registration',authority:{code:'CRM'},registration:'00000',region:'SP',status:'unknown',rqe:null,rqeSpecialty:null,rqeVerifiedAt:null}],verificationDocuments:[],verificationDecisions:[]};
const audit=[],regUpdates=[];let revoked=0,identityChecked=true;
db.user.findUnique=async({where})=>{const name=where.id==='admin-user'?'Administrador medico':'Outro usuario';return{id:where.id,name,email:where.id==='admin-user'?'admin@test.invalid':where.id==='other-admin'?'other@test.invalid':'regular@test.invalid',emailVerifiedAt:new Date(),challenges:[]}};
db.practitioner.findMany=async()=>[]; // Own record lies outside the 200 most-recent rows.
db.practitioner.findUnique=async({where})=>where.id===current.id||where.userId===current.userId?{...current,verificationDecisions:audit}:null;
db.$transaction=async fn=>fn({
 practitioner:{findUnique:db.practitioner.findUnique,updateMany:async({where,data})=>{if(current.updatedAt.getTime()!==where.updatedAt.getTime())return{count:0};current={...current,...data,updatedAt:new Date()};return{count:1}}},
 professionalRegistration:{updateMany:async()=>({count:1}),update:async({data})=>{regUpdates.push(data);return{id:'registration',...data}}},
 accessGrant:{updateMany:async()=>{revoked++;return{count:1}}},accessRequest:{updateMany:async()=>({count:0})},
 professionalVerificationDecision:{create:async({data})=>{audit.push({id:'audit-'+audit.length,...data,createdAt:new Date()});return audit.at(-1)}},
});
const app=express();app.use(express.json());app.use(router);const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const token=uid=>jwt.sign({uid},process.env.JWT_SECRET);
async function call(path,body,uid='admin-user'){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(uid?{Authorization:'Bearer '+token(uid)}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,body:await r.json()}}
try{
 assert.equal((await call('/admin/professionals',null,null)).status,401);
 assert.equal((await call('/admin/professionals',null,'regular')).status,403);
 const listed=await call('/admin/professionals');assert.equal(listed.status,200);assert.equal(listed.body.length,1);assert.equal(listed.body[0].isOwnProfile,true);assert.equal(listed.body[0].verificationStatus,'pending');
 const path='/admin/professionals/professional/decision';
 const input={decision:'approve',note:'Analise manual registrada',evidence:'Conselho oficial consultado em 03/12/2026',registrationId:'registration',checkedIdentityAndCouncil:true,expectedUpdatedAt:current.updatedAt.toISOString()};
 assert.equal((await call(path,{...input,confirmedSelfReview:true},'regular')).status,403);
 assert.equal((await call(path,input)).status,400);assert.equal(audit.length,0);
 assert.equal((await call(path,{...input,confirmedSelfReview:'true'})).status,400);
 assert.equal((await call(path,{...input,confirmedSelfReview:true,checkedIdentityAndCouncil:false})).status,400);
 assert.equal((await call(path,{...input,confirmedSelfReview:true,evidence:''})).status,400);
 assert.equal((await call(path,{...input,confirmedSelfReview:true,registrationId:'another'})).status,400);
 const approved=await call(path,{...input,confirmedSelfReview:true});assert.equal(approved.status,200);assert.equal(approved.body.selfReview,true);assert.equal(current.verificationStatus,'verified');assert.equal(audit.length,1);assert.equal(audit[0].actorUserId,'admin-user');assert.equal(audit[0].registrationSnapshot[0].selfReview,true);assert.equal(regUpdates[0].verificationSource,'mydoctor_admin_manual_self_review');assert.equal(revoked,1);
 assert.equal((await call(path,{...input,confirmedSelfReview:true})).status,409);assert.equal(audit.length,1);
 const history=(await call('/admin/professionals')).body[0].history;assert.equal(history[0].selfReview,true);
 // A second administrator is an ordinary manual review; a client flag cannot forge own-review audit.
 const reviewed=await call(path,{...input,expectedUpdatedAt:current.updatedAt.toISOString(),confirmedSelfReview:true},'other-admin');assert.equal(reviewed.status,200);assert.equal(reviewed.body.selfReview,false);assert.equal(audit.at(-1).registrationSnapshot[0].selfReview,false);assert.equal(regUpdates.at(-1).verificationSource,'mydoctor_admin_manual');
 process.env.MYDOCTOR_ADMIN_EMAILS='';assert.equal((await call('/admin/professionals')).status,403);
 console.log('Own professional profile: admin-only visibility, explicit confirmation, identity/evidence/registration requirements, stale version, audit and grant revocation passed.');
}finally{server.close();await db.$disconnect()}
