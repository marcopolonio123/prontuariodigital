import {Router,type Request,type Response} from 'express';
import {createHash,randomInt} from 'node:crypto';
import bcrypt from 'bcryptjs';
import prisma from './db.js';
import {sendPasswordRecoveryEmail} from './email.js';

const PURPOSE='password_reset',TTL=10*60_000,MAX_ATTEMPTS=5;
const accepted={message:'Se houver uma conta com esse e-mail, enviaremos um código para redefinir a senha. Confira também o spam.'};
const invalid={error:'Código inválido ou expirado. Solicite um novo código.'};
type Sender=typeof sendPasswordRecoveryEmail;
// Independent of user existence; bounded memory, no forwarded IP headers trusted.
function limiter(){
  const buckets=new Map<string,{until:number;count:number}>();
  return (key:string,max:number)=>{
    const now=Date.now();
    if(buckets.size>=10000){for(const [id,item]of buckets)if(item.until<=now)buckets.delete(id);if(buckets.size>=10000&&!buckets.has(key))return false;}
    const value=buckets.get(key);
    if(!value||value.until<=now){buckets.set(key,{until:now+3600_000,count:1});return true;}
    return ++value.count<=max;
  };
}
function address(value:unknown){return typeof value==='string'?value.trim().toLowerCase():'';}
function validEmail(value:string){return value.length<=254&&/^\S+@\S+\.\S+$/.test(value);}
const emailKey=(email:string)=>createHash('sha256').update(email).digest('hex');

export function passwordRecoveryRouter(send:Sender=sendPasswordRecoveryEmail){
  const router=Router(),allow=limiter();
  router.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
  router.post('/auth/password/request',async(req:Request,res:Response)=>{
    const email=address(req.body?.email);
    if(!validEmail(email))return res.status(400).json({error:'Informe um e-mail válido.'});
    if(!allow('request-ip:'+(req.ip??'unknown'),100)||!allow('request-email:'+emailKey(email),10))return res.status(429).json({error:'Aguarde antes de solicitar outro código.'});
    try{
      const code=String(randomInt(100000,1000000)),codeHash=await bcrypt.hash(code,10);
      const user=await prisma.user.findUnique({where:{email},select:{id:true}});
      if(!user)return res.status(202).json(accepted);
      const challenge=await prisma.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
        const current=await tx.user.findUnique({where:{id:user.id},select:{email:true}});
        if(current?.email!==email)return null;
        const recent=await tx.verificationChallenge.findFirst({where:{userId:user.id,purpose:PURPOSE},orderBy:{createdAt:'desc'}});
        if(recent&&Date.now()-recent.createdAt.getTime()<60_000)return null;
        if(await tx.verificationChallenge.count({where:{userId:user.id,purpose:PURPOSE,createdAt:{gt:new Date(Date.now()-3600_000)}}})>=5)return null;
        await tx.verificationChallenge.updateMany({where:{userId:user.id,purpose:PURPOSE,consumedAt:null},data:{consumedAt:new Date()}});
        return tx.verificationChallenge.create({data:{userId:user.id,purpose:PURPOSE,channel:'email',destination:email,codeHash,expiresAt:new Date(Date.now()+TTL)}});
      });
      if(challenge){
        try{await send({to:email,code,expiresInMinutes:TTL/60_000});}
        catch(error){
          await prisma.verificationChallenge.updateMany({where:{id:challenge.id,consumedAt:null},data:{consumedAt:new Date()}});
          console.error('MyDoctor: falha no envio da recuperação de senha',(error as any)?.code??(error as any)?.name??'unknown');
        }
      }
      return res.status(202).json(accepted);
    }catch(error){
      console.error('MyDoctor: recuperação de senha indisponível',(error as any)?.code??(error as any)?.name??'unknown');
      return res.status(503).json({error:'Não foi possível solicitar a recuperação agora. Tente novamente.'});
    }
  });
  router.post('/auth/password/reset',async(req:Request,res:Response)=>{
    const email=address(req.body?.email),code=req.body?.code,password=req.body?.password;
    if(!allow('reset-ip:'+(req.ip??'unknown'),100))return res.status(429).json({error:'Aguarde antes de tentar novamente.'});
    if(!validEmail(email)||typeof code!=='string'||!/^\d{6}$/.test(code))return res.status(400).json(invalid);
    if(typeof password!=='string'||password.length<8)return res.status(400).json({error:'A nova senha deve ter pelo menos 8 caracteres.'});
    if(Buffer.byteLength(password,'utf8')>72)return res.status(400).json({error:'A senha é muito longa. Use uma senha mais curta.'});
    if(password!==req.body?.passwordConfirmation)return res.status(400).json({error:'As senhas não coincidem.'});
    try{
      const user=await prisma.user.findUnique({where:{email},select:{id:true}});
      if(!user)return res.status(400).json(invalid);
      const success=await prisma.$transaction(async tx=>{
        // Serializes attempts, resends and consumption, including simultaneous resets.
        await tx.$queryRaw`SELECT id FROM "User" WHERE id=${user.id} FOR UPDATE`;
        const challenge=await tx.verificationChallenge.findFirst({where:{userId:user.id,purpose:PURPOSE},orderBy:{createdAt:'desc'}});
        if(!challenge||challenge.channel!=='email'||challenge.destination!==email||challenge.consumedAt||challenge.expiresAt.getTime()<=Date.now()||challenge.attempts>=MAX_ATTEMPTS)return false;
        if(!await bcrypt.compare(code,challenge.codeHash)){
          await tx.verificationChallenge.update({where:{id:challenge.id},data:{attempts:{increment:1}}});return false;
        }
        const current=await tx.user.findUniqueOrThrow({where:{id:user.id}});
        if(current.email!==email)return false;
        // Possession of the emailed reset code also confirms this address.
        await tx.user.update({where:{id:user.id},data:{passwordHash:await bcrypt.hash(password,12),emailVerifiedAt:current.emailVerifiedAt??new Date()}});
        await tx.verificationChallenge.updateMany({where:{userId:user.id,consumedAt:null},data:{consumedAt:new Date()}});
        return true;
      },{timeout:10000});
      if(!success)return res.status(400).json(invalid);
      return res.json({message:'Senha redefinida. Entre com a nova senha e confirme o código de acesso enviado por e-mail.'});
    }catch(error){
      console.error('MyDoctor: falha ao redefinir senha',(error as any)?.code??(error as any)?.name??'unknown');
      return res.status(503).json({error:'Não foi possível redefinir a senha agora. Tente novamente.'});
    }
  });
  return router;
}
export default passwordRecoveryRouter();
