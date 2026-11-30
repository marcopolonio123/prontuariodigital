// Run with the environment file of ONE environment, after stopping its web service.
// Default: inspect only. --apply copies and verifies bytes before changing any index.
import {prisma as db} from '../dist/db.js';
import {physicalTransaction,folderMarker,relocatePersonalFile} from '../dist/personal-storage-objects.js';
import {personalFolderKey,personalFileKey} from '../dist/personal-storage-paths.js';
import {lockStorageAccount} from '../dist/storage-quota.js';
const apply=process.argv.includes('--apply');
try{
 const accounts=await db.storageAccount.findMany({select:{userId:true}});
 let changed=0,foldersCount=0;
 for(const {userId} of accounts){
  const folders=await db.storageFolder.findMany({where:{accountId:userId}});
  const files=await db.storageFile.findMany({where:{accountId:userId}});
  const paths=new Set();
  for(const folder of folders){const key=personalFolderKey(userId,folder.id,folders);const normalized=key.slice(0,-1).normalize('NFC').toLocaleLowerCase('pt-BR');if(paths.has(normalized))throw Error('Há pastas com nomes conflitantes. Resolva no aplicativo antes de migrar.');paths.add(normalized);foldersCount++;}
  for(const file of files){const key=personalFileKey(userId,file.folderId,file.name,folders),normalized=key.normalize('NFC').toLocaleLowerCase('pt-BR');if(paths.has(normalized))throw Error('Há nomes de arquivos ou pastas conflitantes. Resolva no aplicativo antes de migrar.');paths.add(normalized);if(file.objectKey!==key)changed++;}
  if(apply)await physicalTransaction(userId,async tx=>{
   await lockStorageAccount(tx,userId);
   // The web service must remain stopped while this migration runs.
   for(const folder of folders)await folderMarker(tx,personalFolderKey(userId,folder.id,folders));
   for(const file of files)await relocatePersonalFile(tx,file,personalFileKey(userId,file.folderId,file.name,folders));
  });
 }
 console.log(JSON.stringify({mode:apply?'applied':'dry-run',accounts:accounts.length,folders:foldersCount,filesRequiringNewPath:changed}));
}catch(error){console.error('Migração não concluída. Os originais continuam preservados.',error);process.exitCode=1;}finally{await db.$disconnect();}
