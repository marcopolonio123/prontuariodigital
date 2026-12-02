import { CHECKOUT_ENABLED, currentStoragePlans, PriceError } from './storage-plans.js';
import {Router,type Request,type Response,type NextFunction} from 'express';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import prisma from './db.js';
import type {Prisma} from '@prisma/client';
import {administrator} from './professional-admin.js';
import {objectStorageEnabled,putPrivateObject,retireStoredFile,readPrivateObject,hash} from './document-storage.js';
import {physicalTransaction,stagePersonalObject,folderMarker,relocatePersonalFile,reflectFolderChange} from './personal-storage-objects.js';
import {personalFileKey,personalFolderKey,pathSegment} from './personal-storage-paths.js';
const router=Router();type AuthRequest=Request&{userId?:string};
export {reserveStorage,releaseStorageReservation} from './storage-quota.js';
import {StorageError,PERSONAL_FILE_LIMIT,ensureAccount,lockStorageAccount,reserveStorage,releaseStorageReservation,managedStorageBytes} from './storage-quota.js';
const fail=(res:Response,error:unknown)=>{if(error instanceof StorageError || error instanceof PriceError)return res.status(error.status).json({error:error.message});if((error as any)?.code==='P2002')return res.status(409).json({error:'Já existe uma pasta com esse nome.'});if((error as any)?.$metadata?.httpStatusCode===412)return res.status(409).json({error:'Já existe um objeto com esse nome no destino.'});return res.status(503).json({error:'Não foi possível concluir a operação de armazenamento. Tente novamente.'});};
function auth(req:AuthRequest,res:Response,next:NextFunction){try{const value=jwt.verify((req.headers.authorization??'').replace(/^Bearer /,''),process.env.JWT_SECRET??'dev-only-mydoctor-jwt-secret-change-me') as {uid:string};if(!value.uid)throw Error();req.userId=value.uid;next();}catch{res.status(401).json({error:'Entre na sua conta para acessar seus arquivos.'});}}
async function admin(req:AuthRequest,res:Response,next:NextFunction){try{const value=await administrator(req);if(!value.authorized)return res.status(403).json({error:'Acesso restrito à administração.'});req.userId=value.user.id;next();}catch{res.status(401).json({error:'Entre na sua conta.'});}}
const route=(handler:(req:AuthRequest,res:Response)=>Promise<unknown>)=>(req:AuthRequest,res:Response)=>{void handler(req,res).catch(error=>fail(res,error));};
const cleanName=(value:unknown,max=180)=>{const name=String(value??'');if(!name||name.length>max||name!==name.trim())throw new StorageError(400,'Confira o nome: não use espaços nas extremidades ou nomes muito longos.');try{return pathSegment(name);}catch{throw new StorageError(400,'O nome não pode conter barras, caracteres de controle, nomes “.” ou “..”.');}};
const version=(value:unknown)=>{const date=new Date(String(value??''));if(!Number.isFinite(date.getTime()))throw new StorageError(400,'Atualize a consulta antes de salvar.');return date;};
async function checkDestination(tx:Prisma.TransactionClient,accountId:string,parentId:string|null,name:string,exceptFile?:string,exceptFolder?:string){
 const normalize=(value:string)=>value.normalize('NFC').toLocaleLowerCase('pt-BR');
 const [files,folders]=await Promise.all([tx.storageFile.findMany({where:{accountId,folderId:parentId},select:{id:true,name:true}}),tx.storageFolder.findMany({where:{accountId,parentId},select:{id:true,name:true}})]);
 if(files.some(f=>f.id!==exceptFile&&normalize(f.name)===normalize(name))||folders.some(f=>f.id!==exceptFolder&&normalize(f.name)===normalize(name)))throw new StorageError(409,'Já existe um arquivo ou pasta com esse nome no destino.');
}
function pageQuery(req:Request){const page=Math.max(1,Math.min(100000,Number(req.query.page)||1)),size=[10,20,50].includes(Number(req.query.size))?Number(req.query.size):10;return {page:Math.floor(page),size};}
const fileSelect={id:true,name:true,notes:true,folderId:true,mimeType:true,sizeBytes:true,createdAt:true,updatedAt:true,folder:{select:{id:true,name:true}}} as const;
router.get('/storage/summary',auth,route(async(req,res)=>{
 const account=await ensureAccount(req.userId!);const [reserved,files,folders,managed]=await Promise.all([prisma.storageReservation.aggregate({where:{accountId:req.userId!,expiresAt:{gt:new Date()}},_sum:{sizeBytes:true}}),prisma.storageFile.count({where:{accountId:req.userId!}}),prisma.storageFolder.count({where:{accountId:req.userId!}}),managedStorageBytes(prisma,req.userId!)]);
 res.setHeader('Cache-Control','private, no-store');return res.json({limitBytes:Number(account.limitBytes),usedBytes:Number(account.usedBytes+managed),personalBytes:Number(account.usedBytes),managedBytes:Number(managed),reservedBytes:reserved._sum.sizeBytes??0,maxFileBytes:PERSONAL_FILE_LIMIT,maxFiles:account.maxFiles,uploadsEnabled:account.uploadsEnabled,files,folders});
}));
router.get('/storage/folders',auth,route(async(req,res)=>{res.setHeader('Cache-Control','private, no-store');return res.json(await prisma.storageFolder.findMany({where:{accountId:req.userId!},select:{id:true,name:true,parentId:true,updatedAt:true,_count:{select:{files:true,children:true}}},orderBy:{name:'asc'}}));}));
router.post('/storage/folders',auth,route(async(req,res)=>{const name=cleanName(req.body.name,80);if(!name)throw new StorageError(400,'Informe o nome da pasta.');await ensureAccount(req.userId!);const result=await physicalTransaction(req.userId!,async tx=>{await lockStorageAccount(tx,req.userId!);const parentId=String(req.body.parentId??'')||null;
 if(parentId){let current=parentId,depth=0;while(current){const folder=await tx.storageFolder.findFirst({where:{id:current,accountId:req.userId!},select:{parentId:true}});if(!folder)throw new StorageError(404,'Pasta pai não encontrada nesta conta.');if(++depth>=10)throw new StorageError(400,'Limite de 10 níveis de pastas atingido.');current=folder.parentId??''}}
 if(await tx.storageFolder.count({where:{accountId:req.userId!}})>=500)throw new StorageError(409,'Limite de 500 pastas atingido.');
 await checkDestination(tx,req.userId!,parentId,name);
 const folder=await tx.storageFolder.create({data:{accountId:req.userId!,parentId,name,normalizedName:name.normalize('NFC').toLocaleLowerCase('pt-BR')},select:{id:true,name:true,parentId:true,updatedAt:true}});
 const folders=await tx.storageFolder.findMany({where:{accountId:req.userId!}});await folderMarker(tx,personalFolderKey(req.userId!,folder.id,folders));return folder;});return res.status(201).json(result);}));
router.put('/storage/folders/:id',auth,route(async(req,res)=>{const name=cleanName(req.body.name,80);if(!name)throw new StorageError(400,'Informe o nome da pasta.');await ensureAccount(req.userId!);await physicalTransaction(req.userId!,async tx=>{await lockStorageAccount(tx,req.userId!);const folders=await tx.storageFolder.findMany({where:{accountId:req.userId!}});const folder=folders.find(f=>f.id===req.params.id);if(!folder||folder.updatedAt.getTime()!==version(req.body.expectedUpdatedAt).getTime())throw new StorageError(409,'Pasta alterada ou indisponível. Atualize a lista.');const parentId=req.body.parentId===undefined?folder.parentId:String(req.body.parentId??'')||null;let current=parentId,depth=0;const seen=new Set<string>();while(current){if(current===folder.id||seen.has(current))throw new StorageError(400,'Uma pasta não pode ser movida para dentro dela mesma ou de suas subpastas.');seen.add(current);const parent=folders.find(f=>f.id===current);if(!parent)throw new StorageError(404,'Destino não encontrado nesta conta.');depth++;current=parent.parentId;}const height=(id:string,visited=new Set<string>()):number=>{if(visited.has(id))throw new StorageError(400,'Estrutura de pastas inválida.');const next=new Set(visited);next.add(id);return 1+Math.max(0,...folders.filter(f=>f.parentId===id).map(f=>height(f.id,next)))};if(depth+height(folder.id)>10)throw new StorageError(400,'Limite de 10 níveis de pastas atingido.');await checkDestination(tx,req.userId!,parentId,name,undefined,folder.id);
 await tx.storageFolder.update({where:{id:folder.id},data:{name,normalizedName:name.normalize('NFC').toLocaleLowerCase('pt-BR'),parentId}});
 const after=folders.map(f=>f.id===folder.id?{...f,name,parentId}:f);await reflectFolderChange(tx,req.userId!,folders,after);});return res.json({saved:true});}));
router.delete('/storage/folders/:id',auth,route(async(req,res)=>{await ensureAccount(req.userId!);await physicalTransaction(req.userId!,async tx=>{await lockStorageAccount(tx,req.userId!);const folder=await tx.storageFolder.findFirst({where:{id:req.params.id,accountId:req.userId!}});if(!folder)throw new StorageError(404,'Pasta não encontrada.');if(await tx.storageFile.count({where:{folderId:folder.id}})||await tx.storageFolder.count({where:{parentId:folder.id,accountId:req.userId!}}))throw new StorageError(409,'Esta pasta contém arquivos ou subpastas. Esvazie a pasta antes de excluí-la.');const folders=await tx.storageFolder.findMany({where:{accountId:req.userId!}});await retireStoredFile(tx,{storageProvider:'s3',storageBucket:process.env.DOCUMENT_STORAGE_BUCKET,objectKey:personalFolderKey(req.userId!,folder.id,folders)});await tx.storageFolder.delete({where:{id:folder.id}});});return res.json({removed:true});}));
router.get('/storage/files',auth,route(async(req,res)=>{
 const {page,size}=pageQuery(req),q=String(req.query.q??'').trim().slice(0,200),folder=String(req.query.folder??'all'),kind=String(req.query.kind??'');
 const where:Prisma.StorageFileWhereInput={accountId:req.userId!,...(folder==='root'?{folderId:null}:folder!=='all'?{folderId:folder}:{}),...(q?{OR:[{name:{contains:q,mode:'insensitive'}},{notes:{contains:q,mode:'insensitive'}}]}:{}),...(kind==='pdf'?{mimeType:'application/pdf'}:kind==='image'?{mimeType:{startsWith:'image/'}}:kind==='other'?{NOT:[{mimeType:'application/pdf'},{mimeType:{startsWith:'image/'}}]}:{})};
 const sort=['name','sizeBytes','createdAt'].includes(String(req.query.sort))?String(req.query.sort):'createdAt',direction=req.query.direction==='asc'?'asc':'desc';
 const [total,overall,items]=await Promise.all([prisma.storageFile.count({where}),prisma.storageFile.count({where:{accountId:req.userId!}}),prisma.storageFile.findMany({where,select:fileSelect,orderBy:[{[sort]:direction},{id:'asc'}],skip:(page-1)*size,take:size})]);
 res.setHeader('Cache-Control','private, no-store');return res.json({items,total,overall,page,size});
}));
// Bound multipart memory use on Business hosting before accepting the request body.
let uploads=0;
function uploadSlot(_req:Request,res:Response,next:NextFunction){if(uploads>=4)return res.status(429).json({error:'Há envios em andamento. Aguarde e tente novamente.'});uploads++;let released=false;const release=()=>{if(!released){released=true;uploads--;}};res.once('finish',release);res.once('close',release);next();}
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:PERSONAL_FILE_LIMIT,files:1,fields:4}}).single('file');
function multipart(req:Request,res:Response,next:NextFunction){upload(req,res,error=>{if(error)return res.status(400).json({error:'Envie um único arquivo de até 25 MB.'});next();});}
function previewType(buffer:Buffer,mime:string){if(mime==='application/pdf'&&buffer.subarray(0,5).toString()==='%PDF-')return mime;if(mime==='image/png'&&buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return mime;if(mime==='image/jpeg'&&buffer[0]===255&&buffer[1]===216&&buffer[2]===255)return mime;if(mime==='image/webp'&&buffer.subarray(0,4).toString()==='RIFF'&&buffer.subarray(8,12).toString()==='WEBP')return mime;return 'application/octet-stream';}
router.post('/storage/files',auth,uploadSlot,multipart,route(async(req,res)=>{
 if(!objectStorageEnabled())throw new StorageError(503,'O armazenamento pessoal ainda não foi ativado pela administração.');
 const file=req.file;if(!file?.buffer?.length)throw new StorageError(400,'Selecione um arquivo com conteúdo.');
 const name=cleanName(Buffer.from(file.originalname,'latin1').toString('utf8'));if(!name)throw new StorageError(400,'Informe o nome do arquivo.');const notes=String(req.body.notes??'').trim();if(notes.length>2000)throw new StorageError(400,'As observações devem ter até 2.000 caracteres.');
 const folderId=String(req.body.folderId??'')||null;
 if(folderId&&!await prisma.storageFolder.findFirst({where:{id:folderId,accountId:req.userId!},select:{id:true}}))throw new StorageError(404,'Pasta não encontrada nesta conta.');
 const reservation=await reserveStorage(req.userId!,file.buffer.length);let stored:Awaited<ReturnType<typeof putPrivateObject>>|undefined;
 try{
  const mimeType=previewType(file.buffer,file.mimetype);
  const result=await physicalTransaction(req.userId!,async tx=>{
   const account=await lockStorageAccount(tx,req.userId!);const pending=await tx.storageReservation.findFirst({where:{id:reservation.id,accountId:req.userId!,expiresAt:{gt:new Date()}}});
   if(!account.uploadsEnabled||!pending||account.usedBytes+await managedStorageBytes(tx,req.userId!)+BigInt(file.buffer.length)>account.limitBytes)throw new StorageError(409,'O envio expirou ou o plano mudou. Atualize a lista e tente novamente.');
   if(folderId&&!await tx.storageFolder.findFirst({where:{id:folderId,accountId:req.userId!}}))throw new StorageError(409,'A pasta foi excluída. Escolha outra pasta.');
   await checkDestination(tx,req.userId!,folderId,name);
   const folders=await tx.storageFolder.findMany({where:{accountId:req.userId!}});
   stored=await stagePersonalObject(personalFileKey(req.userId!,folderId,name,folders),file.buffer,mimeType);
   const saved=await tx.storageFile.create({data:{id:reservation.id,accountId:req.userId!,folderId,name,notes,mimeType,sizeBytes:file.buffer.length,sha256:hash(file.buffer),objectKey:stored!.objectKey,storageBucket:stored!.storageBucket},select:fileSelect});
   await tx.storageDeletion.deleteMany({where:{bucket:stored!.storageBucket,objectKey:stored!.objectKey}});await tx.storageAccount.update({where:{userId:req.userId!},data:{usedBytes:{increment:file.buffer.length}}});await tx.storageReservation.delete({where:{id:reservation.id}});return saved;
  });return res.status(201).json(result);
 }catch(error){if(stored)await retireStoredFile(prisma,stored).catch(()=>console.error('Falha ao registrar limpeza de arquivo pessoal.'));throw error;}
 finally{await releaseStorageReservation(reservation.id).catch(()=>{});}
}));
router.put('/storage/files/:id',auth,route(async(req,res)=>{
 const name=cleanName(req.body.name),notes=String(req.body.notes??'').trim(),folderId=String(req.body.folderId??'')||null;if(!name||notes.length>2000)throw new StorageError(400,'Confira nome e observações do arquivo.');
 await ensureAccount(req.userId!);await physicalTransaction(req.userId!,async tx=>{await lockStorageAccount(tx,req.userId!);if(folderId&&!await tx.storageFolder.findFirst({where:{id:folderId,accountId:req.userId!}}))throw new StorageError(404,'Pasta não encontrada nesta conta.');const file=await tx.storageFile.findFirst({where:{id:req.params.id,accountId:req.userId!,updatedAt:version(req.body.expectedUpdatedAt)}});if(!file)throw new StorageError(409,'O arquivo mudou ou está indisponível. Atualize a lista.');
 await checkDestination(tx,req.userId!,folderId,name,file.id);
 const folders=await tx.storageFolder.findMany({where:{accountId:req.userId!}});
 await relocatePersonalFile(tx,file,personalFileKey(req.userId!,folderId,name,folders));
 await tx.storageFile.update({where:{id:file.id},data:{name,notes,folderId}});});return res.json({saved:true});
}));
router.delete('/storage/files/:id',auth,route(async(req,res)=>{await ensureAccount(req.userId!);await physicalTransaction(req.userId!,async tx=>{await lockStorageAccount(tx,req.userId!);const file=await tx.storageFile.findFirst({where:{id:req.params.id,accountId:req.userId!}});if(!file)throw new StorageError(404,'Arquivo não encontrado nesta conta.');await retireStoredFile(tx,{...file,storageProvider:'s3'});await tx.storageFile.delete({where:{id:file.id}});await tx.storageAccount.update({where:{userId:req.userId!},data:{usedBytes:{decrement:file.sizeBytes}}});});return res.json({removed:true});}));
router.get('/storage/files/:id/download',auth,route(async(req,res)=>{
 const file=await prisma.storageFile.findFirst({where:{id:req.params.id,accountId:req.userId!}});if(!file||!file.objectKey.startsWith(`storage/contas/${req.userId!}/`))throw new StorageError(404,'Arquivo não encontrado nesta conta.');
 res.setHeader('Cache-Control','private, no-store');res.setHeader('Referrer-Policy','no-referrer');const attachment=req.query.download==='1'||file.mimeType==='application/octet-stream';
 // Personal documents always pass through authenticated ownership checks; never return a bearer R2 URL.
 const bytes=await readPrivateObject({...file,storageProvider:'s3'});
 if(bytes.length!==file.sizeBytes||hash(bytes)!==file.sha256)throw new StorageError(503,'Não foi possível validar a integridade do arquivo.');
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Content-Disposition',`${attachment?'attachment':'inline'}; filename*=UTF-8''${encodeURIComponent(file.name)}`);
 return res.type(file.mimeType).send(bytes);
}));
// Plan prices and the payment provider will be configured later. No client or admin
// endpoint can mark an order paid or grant capacity without verified payment.
router.get('/storage/plans',auth,route(async(_req,res)=>{res.setHeader('Cache-Control','private, no-store');return res.json({plans:await currentStoragePlans(),checkoutEnabled:CHECKOUT_ENABLED})}));
router.get('/storage/cart',auth,route(async(req,res)=>{res.setHeader('Cache-Control','private, no-store');const cart=await prisma.storageCart.findUnique({where:{accountId:req.userId!}});return res.json(cart?{...cart,plan:(await currentStoragePlans()).find(p=>p.gb===cart.gb)??null}:null)}));
router.put('/storage/cart',auth,route(async(req,res)=>{
 const gb=Number(req.body.gb),plan=(await currentStoragePlans()).find(p=>p.gb===gb);
 if(!plan)throw new PriceError(400,'Este plano não tem preço vigente. Consulte os planos disponíveis.');
 if(req.body.priceId!==plan.id||req.body.priceVersion!==plan.version)throw new PriceError(409,'O preço foi atualizado. Atualize a lista antes de escolher o plano.');
 const account=await ensureAccount(req.userId!);
 if(BigInt(gb*1e9)<=account.limitBytes)throw new StorageError(400,'Escolha um plano maior que o atual.');
 const cart=await prisma.storageCart.upsert({where:{accountId:req.userId!},create:{accountId:req.userId!,gb},update:{gb}});
 return res.json({...cart,plan});
}));
router.delete('/storage/cart',auth,route(async(req,res)=>{await prisma.storageCart.deleteMany({where:{accountId:req.userId!}});return res.json({removed:true})}));
router.post('/storage/checkout',auth,route(async()=>{throw new StorageError(409,'Pagamento ainda não configurado. Nenhuma cobrança ou liberação de espaço foi realizada.')}));
router.post('/storage/upgrade',auth,route(async()=>{throw new StorageError(410,'Ampliação disponível pelo carrinho após confirmação do pagamento.')}));
router.get('/admin/storage/requests',admin,route(async(_req,res)=>res.json({items:[],total:0,page:1,size:10})));
router.post('/admin/storage/requests/:id/decision',admin,route(async()=>{throw new StorageError(410,'Aprovação administrativa desativada. Espaço adicional depende de pagamento confirmado.')}));
export default router;

