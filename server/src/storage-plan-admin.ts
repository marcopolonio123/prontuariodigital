import {Router, type Response} from 'express';
import type {Prisma} from '@prisma/client';
import prisma from './db.js';
import {requireAdmin, type AdminRequest} from './professional-admin.js';
import {PriceError,priceInput,priceView,priceDate,pricingDay,dayText,isPriceConflict,STORAGE_CAPACITIES} from './storage-plans.js';

const router=Router();
const route=(handler:(req:AdminRequest,res:Response)=>Promise<unknown>)=>
  [requireAdmin,(req:AdminRequest,res:Response)=>{
    res.setHeader('Cache-Control','private, no-store');
    void handler(req,res).catch(error=>{
      if(error instanceof PriceError)return res.status(error.status).json({error:error.message});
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
  if(req.query.gb){const gb=Number(req.query.gb);if(!STORAGE_CAPACITIES.includes(gb as 5|10|20))throw new PriceError(400,'Plano inválido.');where.gb=gb;}
  if(status!=='all')where.archivedAt=status==='archived'?{not:null}:null;
  if(status==='current'){where.validFrom={lte:day};where.OR=[{validUntil:null},{validUntil:{gte:day}}];}
  if(status==='scheduled')where.validFrom={gt:day};
  if(status==='expired')where.validUntil={lt:day};
  const size=[10,20,50].includes(Number(req.query.size))?Number(req.query.size):10;
  const wanted=Math.max(1,Math.min(100000,Math.trunc(Number(req.query.page)||1)));
  const result=await prisma.$transaction(async tx=>{
    const total=await tx.storagePlanPrice.count({where}),page=Math.min(wanted,Math.max(1,Math.ceil(total/size)));
    const items=await tx.storagePlanPrice.findMany({where,orderBy:[{gb:'asc'},{validFrom:'desc'},{id:'asc'}],take:size,skip:(page-1)*size});
    return {total,page,size,referenceDate:dayText(day),items:items.map(row=>priceView(row,day))};
  },{isolationLevel:'RepeatableRead'});
  return res.json(result);
}));

router.post('/admin/storage/prices',...route(async(req,res)=>{
  const input=priceInput(req.body??{});
  const row=await prisma.$transaction(async tx=>{
    const next=await tx.storagePlanPrice.create({data:input});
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
      const old=await tx.storagePlanPrice.findUnique({where:{id:String(req.params.id)}});
      if(!old)throw new PriceError(404,'Preço não encontrado.');
      if(old.version!==version)throw new PriceError(409,'Preço alterado por outro administrador. Atualize a lista.');
      if(action==='edit'&&old.archivedAt)throw new PriceError(409,'Restaure o preço antes de editar.');
      if(action==='archive'&&old.archivedAt||action==='restore'&&!old.archivedAt)throw new PriceError(409,'Situação alterada. Atualize a lista.');
      if(input&&input.gb!==old.gb)throw new PriceError(400,'Cadastre um novo preço para outra capacidade.');
      const changed=await tx.storagePlanPrice.updateMany({where:{id:old.id,version},data:{...(input??{}),...(action==='archive'?{archivedAt:new Date()}:action==='restore'?{archivedAt:null}:{}),version:{increment:1}}});
      if(!changed.count)throw new PriceError(409,'Preço alterado por outro administrador. Atualize a lista.');
      const next=await tx.storagePlanPrice.findUniqueOrThrow({where:{id:old.id}});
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
export default router;
