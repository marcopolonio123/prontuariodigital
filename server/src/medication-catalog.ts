import {listPharmacyPopular,pharmacyPopularCoverage,pharmacyPopularProductCounts} from './pharmacy-popular.js';
import {readFileSync} from 'node:fs';
import {referenceDataFile} from './reference-data.js';
import {gunzipSync} from 'node:zlib';

export class CatalogError extends Error {
  constructor(readonly status:number,message:string) { super(message); }
}
const normalize = (s:string) => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g,' ');
type Item = {registration:string;name:string;ingredient:string;pharmacyPopularEans?:number};
const resultItem = ({registration,name,ingredient}:Item):Item => ({registration,name,ingredient,pharmacyPopularEans:pharmacyPopularCoverage(registration)});
let loadedPath = '';
let catalog: {importedOn:string;items:Map<string, Item & {search:string}>} | undefined;
function load() {
  const path = referenceDataFile('anvisa-medications.json.gz');
  if(catalog && loadedPath === path)return catalog;
  try {
    const source = JSON.parse(gunzipSync(readFileSync(path),{maxOutputLength:8*1024*1024}).toString('utf8'));
    if(!/^\d{4}-\d\d-\d\d$/.test(source.importedOn)||!Array.isArray(source.items)||source.items.length>50000)throw Error();
    const items = new Map<string,Item & {search:string}>();
    for(const [registration,name,ingredient] of source.items) {
      if(!/^\d{9}$/.test(registration)||typeof name!=='string'||!name||name.length>150||typeof ingredient!=='string'||items.has(registration))throw Error();
      items.set(registration,{registration,name,ingredient,search:normalize(name+' '+ingredient)});
    }
    loadedPath=path;
    return catalog={importedOn:source.importedOn,items};
  } catch { throw new CatalogError(503,'O catálogo de medicamentos está indisponível. Você pode preencher a agenda manualmente.'); }
}

export function searchMedicationCatalog(query: unknown) {
  if(typeof query!=='string'||query.length>80||normalize(query).length<3)throw new CatalogError(400,'Digite pelo menos três caracteres para buscar.');
  const {items,importedOn}=load();
  const term=normalize(query),words=term.split(' ');
  const matches:Item[]=[];
  const selected=items.get(term);
  if(selected)return {importedOn,items:[resultItem(selected)]};
  for(const item of items.values())if(words.every(word=>item.search.includes(word)))matches.push({registration:item.registration,name:item.name,ingredient:item.ingredient});
  matches.sort((a,b)=>Number(normalize(b.name).startsWith(term))-Number(normalize(a.name).startsWith(term))||a.name.localeCompare(b.name,'pt-BR')||a.registration.localeCompare(b.registration));
  return {importedOn,items:matches.slice(0,15).map(resultItem)};
}
export function verifiedMedication(registration:unknown) {
  if(typeof registration!=='string'||!/^\d{9}$/.test(registration))throw new CatalogError(400,'Selecione um medicamento do catálogo ou preencha o nome manualmente.');
  const item=load().items.get(registration);
  if(!item)throw new CatalogError(422,'O registro não está nesta edição do catálogo. Selecione novamente ou informe o medicamento manualmente.');
  return {name:item.name,medicationRegistration:item.registration};
}

/** Admin consultation of the packaged edition. This never mutates source data. */
export function listMedicationReferences(query:string,skip:number,take:number,sort:'asc'|'desc',freeOnly=false) {
  const {items,importedOn}=load();
  const words=normalize(query).split(' ');
  const digits=query.replace(/[ .-]/g,'');
  let covered: ReadonlyMap<string,number>|undefined;
  let eanRegistration: string|null|undefined;
  if(freeOnly) {
    try {
      covered=pharmacyPopularProductCounts();
      if(/^\d{13}$/.test(digits))eanRegistration=listPharmacyPopular(digits,1,'asc').items[0]?.registration??null;
    } catch { throw new CatalogError(503,'A lista do Farmácia Popular está indisponível no momento.'); }
  }
  const matches=[...items.values()].filter(item=>
    (!covered||covered.has(item.registration))&&
    (eanRegistration!==undefined?item.registration===eanRegistration:words.every(word=>item.search.includes(word)||item.registration.includes(word)))
  );
  matches.sort((a,b)=>(sort==='asc'?1:-1)*a.name.localeCompare(b.name,'pt-BR')||a.registration.localeCompare(b.registration));
  return {total:matches.length,items:matches.slice(skip,skip+take).map(item=>({
    id:item.registration,name:item.name,code:item.registration,description:item.ingredient,source:'Anvisa',edition:importedOn,pharmacyPopularEans:covered?.get(item.registration)??pharmacyPopularCoverage(item.registration),
  }))};
}
