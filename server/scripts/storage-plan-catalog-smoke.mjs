import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
if(process.env.NODE_ENV!=='test')throw Error('Use um banco isolado de teste.');
const {prisma:db}=await import('../dist/db.js');
const {default:adminModule}=await import('../dist/storage-plan-admin.js');
const {default:storageModule}=await import('../dist/personal-storage.js');
const app=express();app.use(express.json());app.use('/api/v1',adminModule.default??adminModule,storageModule.default??storageModule);
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api/v1`,users=[],planIds=[];
async function user(){const u=await db.user.create({data:{name:'Plan fixture',email:randomUUID()+'@plan.test',passwordHash:'fixture',emailVerifiedAt:new Date()}});users.push(u.id);return {...u,token:jwt.sign({uid:u.id},process.env.JWT_SECRET)};}
let checks=0;
async function call(path,who,method='GET',body,status=200){const res=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(who?{Authorization:'Bearer '+who.token}:{})},body:body?JSON.stringify(body):undefined});const data=await res.json();assert.equal(res.status,status,JSON.stringify(data));checks++;return data;}
const root='/admin/storage/plan-catalog';
try{
  const admin=await user(),owner=await user();process.env.MYDOCTOR_ADMIN_EMAILS=admin.email;
  for(const path of [root,'/admin/storage/plan-options']){await call(path,undefined,'GET',undefined,401);await call(path,owner,'GET',undefined,403);}
  await call(root,owner,'POST',{name:'Negado',gb:30},403);
  for(const body of [{name:'',gb:30},{name:'Plano',gb:1},{name:'Plano',gb:30.5}])await call(root,admin,'POST',body,400);
  const before=await db.storagePlan.count();
  const plan=await call(root,admin,'POST',{name:'Família',gb:30},201);planIds.push(plan.id);
  await call(root,admin,'POST',{name:'Duplicado',gb:30},409);
  const first=await call('/admin/storage/prices',admin,'POST',{planId:plan.id,priceCents:432,validFrom:'2020-01-01',validUntil:'2029-12-31'},201);
  const future=await call('/admin/storage/prices',admin,'POST',{planId:plan.id,priceCents:543,validFrom:'2030-01-01'},201);
  assert.equal(first.planId,future.planId);assert.equal(first.planId,plan.id);assert.equal(await db.storagePlan.count(),before+1);assert.equal(await db.storagePlanPrice.count({where:{planId:plan.id}}),2);
  await call('/admin/storage/prices',admin,'POST',{planId:'missing',priceCents:100,validFrom:'2020-01-01'},404);
  await call('/admin/storage/prices',admin,'POST',{planId:plan.id,priceCents:100,validFrom:'2029-12-31'},409);
  const renamed=await call(root+'/'+plan.id,admin,'PUT',{name:'Família ampliada',gb:30,expectedVersion:plan.version});
  await call(root+'/'+plan.id,admin,'PUT',{name:'Outra',gb:30,expectedVersion:plan.version},409);
  await call(root+'/'+plan.id,admin,'PUT',{name:renamed.name,gb:31,expectedVersion:renamed.version},409);
  const prices=await call('/admin/storage/prices?planId='+plan.id,admin);assert.equal(prices.total,2);assert(prices.items.every(p=>p.planName===renamed.name&&p.planId===plan.id));
  assert.equal((await call(root+'?q=ampliada&status=active',admin)).total,1);
  let catalog=await call('/storage/plans',owner);let offer=catalog.plans.find(p=>p.planId===plan.id);assert(offer);assert.equal(offer.name,renamed.name);assert.equal(offer.gb,30);
  await call('/storage/cart',owner,'PUT',{gb:30,priceId:offer.id,priceVersion:offer.version});
  assert.equal((await call('/storage/cart',owner)).plan.planId,plan.id);
  const inactive=await call(root+'/'+plan.id,admin,'DELETE',{expectedVersion:renamed.version});assert.equal(inactive.active,false);
  assert(!(await call('/storage/plans',owner)).plans.some(p=>p.planId===plan.id));assert.equal((await call('/storage/cart',owner)).plan,null);
  assert.equal((await call(root+'?status=inactive',admin)).items.find(p=>p.id===plan.id).active,false);
  const restored=await call(root+'/'+plan.id+'/restore',admin,'POST',{expectedVersion:inactive.version});assert.equal(restored.id,plan.id);
  assert((await call('/storage/plans',owner)).plans.some(p=>p.planId===plan.id));
  assert.equal(await db.storagePlanPrice.count({where:{planId:plan.id}}),2);
  assert.equal((await db.storageAccount.findUnique({where:{userId:owner.id}})).limitBytes,1000000000n);
  const history=await call(root+'/'+plan.id+'/history',admin);assert.deepEqual(history.items.map(r=>r.action),['restore','archive','edit','create']);assert(history.items.every(r=>r.actorId===admin.id));
  for(let i=0;i<11;i++){const p=await call(root,admin,'POST',{name:'Página '+i,gb:100+i},201);planIds.push(p.id);}
  const page=await call(root+'?q=Página&page=2',admin);assert.equal(page.total,11);assert.equal(page.items.length,1);
  console.log(`Planos separados: ${checks} verificações HTTP; vínculo estável, múltiplas vigências, cadastro, filtros, histórico e inativação aprovados.`);
}finally{
  await new Promise(r=>server.close(r));
  await db.storagePlanPriceRevision.deleteMany({where:{price:{planId:{in:planIds}}}});await db.storagePlanPrice.deleteMany({where:{planId:{in:planIds}}});await db.storagePlanRevision.deleteMany({where:{planId:{in:planIds}}});await db.storagePlan.deleteMany({where:{id:{in:planIds}}});
  await db.storageCart.deleteMany({where:{accountId:{in:users}}});await db.storageAccount.deleteMany({where:{userId:{in:users}}});await db.user.deleteMany({where:{id:{in:users}}});await db.$disconnect();
}
