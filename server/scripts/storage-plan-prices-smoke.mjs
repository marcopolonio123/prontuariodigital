import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
if(process.env.NODE_ENV!=='test')throw Error('Use um banco isolado com NODE_ENV=test.');
const {prisma:db}=await import('../dist/db.js');
const {default:adminRoutes}=await import('../dist/storage-plan-admin.js');
const {default:storageRoutes}=await import('../dist/personal-storage.js');
const {pricingDay,priceDate,currentStoragePlans}=await import('../dist/storage-plans.js');
// Fixtures must never share a catalog with real users.
assert.equal(await db.storagePlanPrice.count(),0,'Banco de teste deve ter catálogo vazio.');
const app=express();app.use(express.json());app.use('/api/v1',adminRoutes.default??adminRoutes,storageRoutes.default??storageRoutes);
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}/api/v1`;
const users=[];
const planIds=new Map((await db.storagePlan.findMany()).map(p=>[p.gb,p.id]));
async function user(verified=true){const row=await db.user.create({data:{name:'Fixture',email:randomUUID()+'@pricing.test',passwordHash:'fixture',emailVerifiedAt:verified?new Date():null}});users.push(row.id);return {...row,token:jwt.sign({uid:row.id},process.env.JWT_SECRET)};}
async function call(path,who,method='GET',body){if(body&&typeof body.gb==='number'&&path.startsWith('/admin/storage/prices'))body={...body,planId:planIds.get(body.gb)};const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(who?{Authorization:'Bearer '+who.token}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
let checks=0;
async function expect(path,who,method,body,status=200){const r=await call(path,who,method,body);assert.equal(r.status,status,JSON.stringify(r));checks++;return r.data;}
const path='/admin/storage/prices';
try{
  const admin=await user(),owner=await user(),unverified=await user(false);
  process.env.MYDOCTOR_ADMIN_EMAILS=admin.email+','+unverified.email;
  for(const who of [undefined,owner,unverified])for(const method of ['GET','POST','PUT','DELETE'])await expect(path+(method==='PUT'||method==='DELETE'?'/unknown':''),who,method,method==='GET'?undefined:{},who?403:401);
  assert.equal(pricingDay(new Date('2026-12-02T02:59:59Z')).toISOString().slice(0,10),'2026-12-01');
  assert.equal(pricingDay(new Date('2026-12-02T03:00:00Z')).toISOString().slice(0,10),'2026-12-02');
  assert.throws(()=>priceDate('2026-02-30'));
  assert.deepEqual((await expect('/storage/plans',owner)).plans,[]);
  for(const input of [
    {gb:3,priceCents:123,validFrom:'2020-01-01'},
    {gb:5,priceCents:-1,validFrom:'2020-01-01'},
    {gb:5,priceCents:1.5,validFrom:'2020-01-01'},
    {gb:5,priceCents:123,validFrom:'2026-02-30'},
    {gb:5,priceCents:123,validFrom:'2026-12-02',validUntil:'2026-12-01'},
  ])await expect(path,admin,'POST',input,400);
  const first=await expect(path,admin,'POST',{gb:5,priceCents:123,validFrom:'2020-01-01',validUntil:'2090-12-31'},201);
  await expect(path,admin,'POST',{gb:5,priceCents:456,validFrom:'2090-12-31'},409);
  const future=await expect(path,admin,'POST',{gb:5,priceCents:456,validFrom:'2091-01-01'},201);
  assert.equal((await currentStoragePlans(db,priceDate('2090-12-31')))[0].id,first.id);
  assert.equal((await currentStoragePlans(db,priceDate('2091-01-01')))[0].id,future.id);
  const concurrent=await Promise.all([1,2].map(()=>call(path,admin,'POST',{gb:10,priceCents:789,validFrom:'2020-01-01'})));
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[201,409]);checks++;
  const plan=(await expect('/storage/plans',owner)).plans.find(p=>p.gb===5);
  await expect('/storage/cart',owner,'PUT',{gb:5,priceId:plan.id,priceVersion:999},409);
  const cart=await expect('/storage/cart',owner,'PUT',{gb:5,priceId:plan.id,priceVersion:plan.version});assert.equal(cart.plan.priceCents,123);
  const edited=await expect(path+'/'+first.id,admin,'PUT',{gb:5,priceCents:234,validFrom:'2020-01-01',validUntil:'2090-12-31',expectedVersion:first.version});
  await expect(path+'/'+first.id,admin,'PUT',{gb:5,priceCents:345,validFrom:'2020-01-01',expectedVersion:first.version},409);
  await expect(path+'/'+first.id,admin,'DELETE',{expectedVersion:first.version},409);
  assert.equal((await expect('/storage/cart',owner)).plan.priceCents,234);
  const archived=await expect(path+'/'+first.id,admin,'DELETE',{expectedVersion:edited.version});
  assert.equal((await expect('/storage/cart',owner)).plan,null);
  const replacement=await expect(path,admin,'POST',{gb:5,priceCents:567,validFrom:'2020-01-01',validUntil:'2090-12-31'},201);
  await expect(path+'/'+first.id+'/restore',admin,'POST',{expectedVersion:archived.version},409);
  await expect(path+'/'+replacement.id,admin,'DELETE',{expectedVersion:replacement.version});
  await expect(path+'/'+first.id+'/restore',admin,'POST',{expectedVersion:archived.version});
  const history=await expect(path+'/'+first.id+'/history',admin);assert.deepEqual(history.items.map(x=>x.action),['restore','archive','edit','create']);assert(history.items.every(x=>x.actorId===admin.id));
  const filtered=await expect(path+'?gb=5&status=scheduled&at=2090-12-31',admin);assert.equal(filtered.total,1);assert.equal(filtered.items[0].id,future.id);
  assert.equal((await expect(path+'?gb=5&status=expired&at=2091-01-01',admin)).items[0].id,first.id);
  for(let i=0;i<12;i++)await expect(path,admin,'POST',{gb:20,priceCents:100+i,validFrom:`2010-${String(i+1).padStart(2,'0')}-01`,validUntil:`2010-${String(i+1).padStart(2,'0')}-01`},201);
  const page=await expect(path+'?gb=20&page=2',admin);assert.equal(page.total,12);assert.equal(page.items.length,2);
  assert.equal((await db.storageAccount.findUnique({where:{userId:owner.id}})).limitBytes,1000000000n);
  await expect('/storage/checkout',owner,'POST',{},409);
  console.log(`Preços: ${checks} verificações HTTP + datas, concorrência, histórico e cota aprovados.`);
}finally{
  await new Promise(resolve=>server.close(resolve));
  await db.storagePlanPriceRevision.deleteMany();await db.storagePlanPrice.deleteMany();
  await db.storageCart.deleteMany({where:{accountId:{in:users}}});await db.storageAccount.deleteMany({where:{userId:{in:users}}});await db.user.deleteMany({where:{id:{in:users}}});await db.$disconnect();
}
