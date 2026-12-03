import { Router, type RequestHandler } from 'express';
import { parseProviderPolicy, providerSettingsView, ProviderPolicyError } from './prescription-provider-policy.js';

export function prescriptionProviderAdminRouter(db: any, authorize: RequestHandler, env = process.env) {
  const router = Router();
  router.use('/admin/prescription-providers', authorize, (_req, res, next) => { res.setHeader('Cache-Control','private, no-store'); next(); });
  const guard = (handler: (req: any, res: any)=>Promise<any>) => async(req: any,res: any)=>{
    try { await handler(req,res); }
    catch(error) { res.status(error instanceof ProviderPolicyError ? error.status : 503).json({error:error instanceof ProviderPolicyError ? error.message : 'Não foi possível acessar as configurações. Verifique a migração e tente novamente.'}); }
  };
  const current = async(client=db)=>{
    const row=await client.prescriptionProviderConfig.findUnique({where:{id:'prescriptions'}});
    if(!row)throw new ProviderPolicyError(503,'Execute a migração de configuração de provedores.');
    return row;
  };
  router.get('/admin/prescription-providers',guard(async(_req,res)=>res.json(providerSettingsView(await current(),env))));
  router.put('/admin/prescription-providers',guard(async(req,res)=>{
    const policy=parseProviderPolicy(req.body);
    const result=await db.$transaction(async(tx:any)=>{
      const old=await current(tx);
      if(old.version!==policy.version)throw new ProviderPolicyError(409,'Outro administrador alterou a configuração. Recarregue antes de salvar.');
      const changed=await tx.prescriptionProviderConfig.updateMany({where:{id:old.id,version:policy.version},data:{enabled:policy.enabled,automaticFailover:policy.automaticFailover,providers:policy.providers,version:{increment:1},updatedBy:req.actor.id}});
      if(!changed.count)throw new ProviderPolicyError(409,'A configuração mudou. Recarregue antes de salvar.');
      const row=await current(tx);
      await tx.prescriptionProviderRevision.create({data:{configId:old.id,actorId:req.actor.id,actorName:req.actor.name,version:row.version,snapshot:parseProviderPolicy(row)}});
      return row;
    });
    res.json(providerSettingsView(result,env));
  }));
  router.get('/admin/prescription-providers/history',guard(async(_req,res)=>{
    const rows=await db.prescriptionProviderRevision.findMany({where:{configId:'prescriptions'},orderBy:{version:'desc'},take:30,select:{id:true,actorName:true,version:true,snapshot:true,createdAt:true}});
    res.json(rows);
  }));
  return router;
}
