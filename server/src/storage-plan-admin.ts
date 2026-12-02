import {Router, type Response} from 'express';
import type {Prisma} from '@prisma/client';
import prisma from './db.js';
import {requireAdmin, type AdminRequest} from './professional-admin.js';
import {PriceError,priceInput,priceView,priceDate,pricingDay,dayText,isPriceConflict} from './storage-plans.js';

const router=Router();
const route=(handler:(req:AdminRequest,res:Response)=>Promise<unknown>)=>
  [requireAdmin,(req:AdminRequest,res:Response)=>{
    res.setHeader('Cache-Control','private, no-store');
    void handler(req,res).catch(error=>{
      if(error instanceof PriceError)return res.status(error.status).json({error:error.message});
      if(error?.code==='P2002')return res.status(409).json({error:'Já existe um plano com esta capacidade.'});
      if(isPriceConflict(error))return res.status(409).json({error:'Já existe um preço para este plano nesse período. Confira o fim da vigência anterior.'});
      console.error('MyDoctor: falha no cadastro de preços',error?.code??error?.name);
      return res.status(503).json({error:'Não foi possível atualizar a tabela de preços. Tente novamente.'});
    });
  }] as const;
const expected=(value:unknown)=>{
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<1)throw new PriceError(400,'Atualize a consulta antes de salvar.');
  return value;
};

router.get('/admin/storage/prices',...route(async(req,res)=>{
  const day=req.query.at?priceDate(req.query.at):pricingDay();
  const status=String(req.query.status??'all');
  if(!['all','current','scheduled','expired','archived'].includes(status))throw new PriceError(400,'Situação inválida.');
  const where:Prisma.StoragePlanPriceWhereInput={};
  if(req.query.planId)where.planId=String(req.query.planId);
  if(req.query.gb){const gb=Number(req.query.gb);if(!Number.isInteger(gb)||gb<2||gb>10000)throw new PriceError(400,'Plano inválido.');where.gb=gb;}
  if(status!=='all')where.archivedAt=status==='archived'?{not:null}:null;
  if(status==='current'){where.validFrom={lte:day};where.OR=[{validUntil:null},{validUntil:{gte:day}}];}
  if(status==='scheduled')where.validFrom={gt:day};
  if(status==='expired')where.validUntil={lt:day};
  const size=[10,20,50].includes(Number(req.query.size))?Number(req.query.size):10;
  const wanted=Math.max(1,Math.min(100000,Math.trunc(Number(req.query.page)||1)));
  const result=await prisma.$transaction(async tx=>{
    const total=await tx.storagePlanPrice.count({where}),page=Math.min(wanted,Math.max(1,Math.ceil(total/size)));
    const items=await tx.storagePlanPrice.findMany({include:{plan:true},where,orderBy:[{gb:'asc'},{validFrom:'desc'},{id:'asc'}],take:size,skip:(page-1)*size});
    return {total,page,size,referenceDate:dayText(day),items:items.map(row=>priceView(row,day))};
  },{isolationLevel:'RepeatableRead'});
  return res.json(result);
}));

router.post('/admin/storage/prices',...route(async(req,res)=>{
  const input=priceInput(req.body??{});
  const row=await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "StoragePlan" WHERE id=${input.planId} FOR UPDATE`;
    const plan=await tx.storagePlan.findUnique({where:{id:input.planId}});
    if(!plan)throw new PriceError(404,'Plano não encontrado.');
    const next=await tx.storagePlanPrice.create({data:{...input,gb:plan.gb},include:{plan:true}});
    await tx.storagePlanPriceRevision.create({data:{priceId:next.id,actorId:req.actor!.id,action:'create',version:next.version,snapshot:JSON.parse(JSON.stringify(priceView(next)))}});
    return next;
  });
  return res.status(201).json(priceView(row));
}));

for(const action of ['edit','archive','restore'] as const){
  const path='/admin/storage/prices/:id'+(action==='restore'?'/restore':'');
  const method=action==='edit'?'put':action==='archive'?'delete':'post';
  router[method](path,...route(async(req,res)=>{
    const version=expected(req.body?.expectedVersion);
    const input=action==='edit'?priceInput(req.body??{}):null;
    const row=await prisma.$transaction(async tx=>{
      const old=await tx.storagePlanPrice.findUnique({where:{id:String(req.params.id)},include:{plan:true}});
      if(!old)throw new PriceError(404,'Preço não encontrado.');
      if(old.version!==version)throw new PriceError(409,'Preço alterado por outro administrador. Atualize a lista.');
      if(action==='edit'&&old.archivedAt)throw new PriceError(409,'Restaure o preço antes de editar.');
      if(action==='archive'&&old.archivedAt||action==='restore'&&!old.archivedAt)throw new PriceError(409,'Situação alterada. Atualize a lista.');
      if(input&&input.planId!==old.planId)throw new PriceError(400,'O preço pertence a este plano. Cadastre outro preço para mudar de plano.');
      const changed=await tx.storagePlanPrice.updateMany({where:{id:old.id,version},data:{...(input??{}),...(action==='archive'?{archivedAt:new Date()}:action==='restore'?{archivedAt:null}:{}),version:{increment:1}}});
      if(!changed.count)throw new PriceError(409,'Preço alterado por outro administrador. Atualize a lista.');
      const next=await tx.storagePlanPrice.findUniqueOrThrow({where:{id:old.id},include:{plan:true}});
      await tx.storagePlanPriceRevision.create({data:{priceId:next.id,actorId:req.actor!.id,action,version:next.version,snapshot:JSON.parse(JSON.stringify(priceView(next)))}});
      return next;
    });
    return res.json(priceView(row));
  }));
}
router.get('/admin/storage/prices/:id/history',...route(async(req,res)=>{
  const priceId=String(req.params.id);
  if(!await prisma.storagePlanPrice.count({where:{id:priceId}}))throw new PriceError(404,'Preço não encontrado.');
  const page=Math.max(1,Math.min(100000,Math.trunc(Number(req.query.page)||1))),size=20;
  const [total,items]=await prisma.$transaction([prisma.storagePlanPriceRevision.count({where:{priceId}}),prisma.storagePlanPriceRevision.findMany({where:{priceId},orderBy:{version:'desc'},take:size,skip:(page-1)*size})]);
  return res.json({items,total,page,size});
}));
const planInput=(body:Record<string,unknown>)=>{
  const name=typeof body.name==='string'?body.name.trim():'';
  if(name.length<2||name.length>100)throw new PriceError(400,'Informe o nome do plano, com 2 a 100 caracteres.');
  if(typeof body.gb!=='number'||!Number.isSafeInteger(body.gb)||body.gb<2||body.gb>10000)throw new PriceError(400,'Informe a capacidade inteira entre 2 e 10000 GB.');
  return {name,gb:body.gb};
};
router.get('/admin/storage/plan-options',...route(async(_req,res)=>res.json(await prisma.storagePlan.findMany({orderBy:{gb:'asc'},take:1000}))));
router.get('/admin/storage/plan-catalog',...route(async(req,res)=>{
  const q=typeof req.query.q==='string'?req.query.q.trim().slice(0,100):'';
  const status=String(req.query.status??'all');
  if(!['all','active','inactive'].includes(status))throw new PriceError(400,'Situação inválida.');
  const where:Prisma.StoragePlanWhereInput={...(q?{name:{contains:q,mode:'insensitive'}}:{}),...(status==='all'?{}:{active:status==='active'})};
  const size=10,wanted=Math.max(1,Math.min(100000,Math.trunc(Number(req.query.page)||1)));
  return res.json(await prisma.$transaction(async tx=>{
    const total=await tx.storagePlan.count({where}),page=Math.min(wanted,Math.max(1,Math.ceil(total/size)));
    const items=await tx.storagePlan.findMany({where,orderBy:[{gb:'asc'},{id:'asc'}],skip:(page-1)*size,take:size});
    return {items,total,page,size};
  },{isolationLevel:'RepeatableRead'}));
}));
router.post('/admin/storage/plan-catalog',...route(async(req,res)=>{
  const input=planInput(req.body??{});
  const row=await prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(734829107)`;
    if(await tx.storagePlan.count()>=1000)throw new PriceError(409,'Limite de planos cadastrados atingido.');
    const next=await tx.storagePlan.create({data:input});
    await tx.storagePlanRevision.create({data:{planId:next.id,actorId:req.actor!.id,action:'create',version:next.version,snapshot:JSON.parse(JSON.stringify(next))}});
    return next;
  });
  return res.status(201).json(row);
}));
for(const action of ['edit','archive','restore'] as const){
  const method=action==='edit'?'put':action==='archive'?'delete':'post';
  router[method]('/admin/storage/plan-catalog/:id'+(action==='restore'?'/restore':''),...route(async(req,res)=>{
    const version=expected(req.body?.expectedVersion),input=action==='edit'?planInput(req.body??{}):null;
    const row=await prisma.$transaction(async tx=>{
      // Lock the plan before checking dependent prices. New price writers take the same lock.
      await tx.$queryRaw`SELECT id FROM "StoragePlan" WHERE id=${String(req.params.id)} FOR UPDATE`;
      const old=await tx.storagePlan.findUnique({where:{id:String(req.params.id)}});
      if(!old)throw new PriceError(404,'Plano não encontrado.');
      if(old.version!==version)throw new PriceError(409,'Plano alterado por outro administrador. Atualize a lista.');
      if(action==='archive'&&!old.active||action==='restore'&&old.active)throw new PriceError(409,'Situação alterada. Atualize a lista.');
      if(input&&input.gb!==old.gb){
        const [prices,carts]=await Promise.all([tx.storagePlanPrice.count({where:{planId:old.id}}),tx.storageCart.count({where:{gb:old.gb}})]);
        if(prices||carts||await tx.storageAccount.count({where:{limitBytes:BigInt(old.gb)*1000000000n}}))throw new PriceError(409,'Este plano já tem histórico ou uso. Cadastre outro plano para mudar a capacidade.');
      }
      const changed=await tx.storagePlan.updateMany({where:{id:old.id,version},data:{...(input??{}),...(action==='archive'?{active:false}:action==='restore'?{active:true}:{}),version:{increment:1}}});
      if(!changed.count)throw new PriceError(409,'Plano alterado por outro administrador. Atualize a lista.');
      const next=await tx.storagePlan.findUniqueOrThrow({where:{id:old.id}});
      await tx.storagePlanRevision.create({data:{planId:next.id,actorId:req.actor!.id,action,version:next.version,snapshot:JSON.parse(JSON.stringify(next))}});
      return next;
    });
    return res.json(row);
  }));
}
router.get('/admin/storage/plan-catalog/:id/history',...route(async(req,res)=>{
  const planId=String(req.params.id),page=Math.max(1,Math.min(100000,Math.trunc(Number(req.query.page)||1))),size=20;
  if(!await prisma.storagePlan.count({where:{id:planId}}))throw new PriceError(404,'Plano não encontrado.');
  const [total,items]=await prisma.$transaction([prisma.storagePlanRevision.count({where:{planId}}),prisma.storagePlanRevision.findMany({where:{planId},orderBy:{version:'desc'},take:size,skip:(page-1)*size})]);
  return res.json({items,total,page,size});
}));
export default router;
