// R2 keys preserve the names shown in Meu HD. Managed medical files use other prefixes.
export type FolderPathEntry = {id:string; name:string; parentId:string|null};
export function pathSegment(name:string):string {
 if(!name || name==='.' || name==='..' || /[\\/\x00-\x1f\x7f]/.test(name)) throw new Error('Nome inválido para armazenamento.');
 return name;
}
export function personalRoot(accountId:string){return `storage/contas/${pathSegment(accountId)}/Meu HD/`;}
export function personalFolderKey(accountId:string,folderId:string|null,folders:FolderPathEntry[]):string {
 const names:string[]=[],seen=new Set<string>();let id=folderId;
 while(id){if(seen.has(id))throw new Error('Estrutura circular de pastas.');seen.add(id);const folder=folders.find(f=>f.id===id);if(!folder)throw new Error('Pasta não encontrada nesta conta.');names.unshift(pathSegment(folder.name));id=folder.parentId;}
 const key=personalRoot(accountId)+(names.length?names.join('/')+'/':'');
 if(Buffer.byteLength(key,'utf8')>1024)throw new Error('O caminho completo excede 1.024 bytes.');return key;
}
export function personalFileKey(accountId:string,folderId:string|null,name:string,folders:FolderPathEntry[]){
 const key=personalFolderKey(accountId,folderId,folders)+pathSegment(name);
 if(Buffer.byteLength(key,'utf8')>1024)throw new Error('O caminho completo excede 1.024 bytes.');return key;
}
