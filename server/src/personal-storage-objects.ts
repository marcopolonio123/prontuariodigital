import type {Prisma} from '@prisma/client';
import prisma from './db.js';
import {StorageError} from './storage-quota.js';
import {hash,readPrivateObject,putNamedPersonalObject,personalStorageBucket,retireStoredFile} from './document-storage.js';
import {personalFileKey,personalFolderKey,type FolderPathEntry} from './personal-storage-paths.js';
export const physicalTransaction=<T>(accountId:string,action:(tx:Prisma.TransactionClient)=>Promise<T>)=>prisma.$transaction(async tx=>{
 await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'personal-storage:'+accountId},0))`;
 return action(tx);
},{timeout:120000,maxWait:10000});
// Persist cleanup intent before writing. A crash cannot lose the only record of a staged object.
// Cleanup takes the same advisory lock; it cannot delete an object while its index is committing.
export async function stagePersonalObject(key:string,content:Buffer,mimeType:string){
 const bucket=personalStorageBucket();
 await prisma.storageDeletion.upsert({where:{bucket_objectKey:{bucket,objectKey:key}},create:{bucket,objectKey:key,nextAttemptAt:new Date(Date.now()+86400000)},update:{nextAttemptAt:new Date(Date.now()+86400000)}});
 try{return await putNamedPersonalObject(key,content,mimeType)}catch(error){
  if((error as any)?.$metadata?.httpStatusCode===412){
   // A conditional-write conflict did not create this object. Never schedule its removal.
   await prisma.storageDeletion.deleteMany({where:{bucket,objectKey:key}});
   throw new StorageError(409,'Já existe um objeto com esse nome no destino. Nenhum arquivo foi substituído.');
  }
  throw error;
 }
}
export async function folderMarker(tx:Prisma.TransactionClient,key:string){
 // Markers are empty R2 objects and make empty folders visible in the Cloudflare console.
 await stagePersonalObject(key,Buffer.alloc(0),'application/x-directory');
 await tx.storageDeletion.deleteMany({where:{bucket:personalStorageBucket(),objectKey:key}});
}
export async function relocatePersonalFile(tx:Prisma.TransactionClient,file:{id:string;objectKey:string;storageBucket:string;sizeBytes:number;sha256:string;mimeType:string},key:string){
 if(file.objectKey===key&&file.storageBucket===personalStorageBucket())return;
 const bytes=await readPrivateObject({...file,storageProvider:'s3'});
 if(bytes.length!==file.sizeBytes||hash(bytes)!==file.sha256)throw new StorageError(409,'O arquivo original não passou na validação. Nenhum original foi removido.');
 const stored=await stagePersonalObject(key,bytes,file.mimeType);
 await tx.storageFile.update({where:{id:file.id},data:{objectKey:stored.objectKey,storageBucket:stored.storageBucket}});
 await tx.storageDeletion.deleteMany({where:{bucket:stored.storageBucket,objectKey:stored.objectKey}});
 await retireStoredFile(tx,{...file,storageProvider:'s3'});
}
export async function reflectFolderChange(tx:Prisma.TransactionClient,accountId:string,before:FolderPathEntry[],after:FolderPathEntry[]){
 const changed=after.filter(f=>personalFolderKey(accountId,f.id,before)!==personalFolderKey(accountId,f.id,after));
 const ids=changed.map(f=>f.id);
 const files=await tx.storageFile.findMany({where:{accountId,folderId:{in:ids}}});
 // Original objects stay intact until the whole DB transaction commits.
 for(const folder of changed)await folderMarker(tx,personalFolderKey(accountId,folder.id,after));
 for(const file of files)await relocatePersonalFile(tx,file,personalFileKey(accountId,file.folderId,file.name,after));
 for(const folder of changed)await retireStoredFile(tx,{storageProvider:'s3',storageBucket:personalStorageBucket(),objectKey:personalFolderKey(accountId,folder.id,before)});
}
