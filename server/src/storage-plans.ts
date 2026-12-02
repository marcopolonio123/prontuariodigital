import prisma from './db.js';
import type {Prisma,StoragePlanPrice,StoragePlan} from '@prisma/client';
export const FREE_STORAGE_BYTES = 1_000_000_000n;
export const CHECKOUT_ENABLED = false;
type Reader=Pick<Prisma.TransactionClient,'storagePlanPrice'>;
export class PriceError extends Error {
  constructor(readonly status:number,message:string){super(message);}
}
export function priceDate(value:unknown):Date {
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))throw new PriceError(400,'Informe uma data de vigência válida.');
  const date=new Date(value+'T00:00:00.000Z');
  if(!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==value || date.getUTCFullYear()<2000 || date.getUTCFullYear()>9999)
    throw new PriceError(400,'Data de vigência inválida.');
  return date;
}
export function pricingDay(now=new Date()):Date {
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part=(type:string)=>parts.find(p=>p.type===type)!.value;
  return priceDate(`${part('year')}-${part('month')}-${part('day')}`);
}
export const dayText=(date:Date)=>date.toISOString().slice(0,10);
export function priceInput(body:Record<string,unknown>){
  if(typeof body.planId!=='string'||!body.planId.trim()||body.planId.length>100)throw new PriceError(400,'Selecione o plano cadastrado.');
  if(typeof body.priceCents!=='number'||!Number.isSafeInteger(body.priceCents)||body.priceCents<0||body.priceCents>100000000)
    throw new PriceError(400,'Informe o preço em reais, com no máximo duas casas decimais.');
  const validFrom=priceDate(body.validFrom);
  const validUntil=body.validUntil==null||body.validUntil===''?null:priceDate(body.validUntil);
  if(validUntil && validUntil<validFrom)throw new PriceError(400,'A data final deve ser igual ou posterior à inicial.');
  return {planId:body.planId,priceCents:body.priceCents,currency:'BRL',validFrom,validUntil};
}
export function priceView(row:StoragePlanPrice & {plan?:StoragePlan},day=pricingDay()){
  return {...row,planName:row.plan?.name??'',planActive:row.plan?.active??false,validFrom:dayText(row.validFrom),validUntil:row.validUntil?dayText(row.validUntil):null,
    status:row.archivedAt?'archived':row.validFrom>day?'scheduled':row.validUntil&&row.validUntil<day?'expired':'current'};
}
export async function currentStoragePlans(reader:Reader=prisma,day=pricingDay()){
  const rows=await reader.storagePlanPrice.findMany({include:{plan:true},where:{plan:{active:true},archivedAt:null,validFrom:{lte:day},OR:[{validUntil:null},{validUntil:{gte:day}}]},orderBy:{gb:'asc'}});
  if(new Set(rows.map(r=>r.gb)).size!==rows.length)throw new PriceError(503,'Há vigências sobrepostas no catálogo. Contate a administração.');
  return rows.map(row=>({id:row.id,version:row.version,planId:row.planId,name:row.plan.name,gb:row.plan.gb,priceCents:row.priceCents,currency:row.currency,
    validFrom:dayText(row.validFrom),validUntil:row.validUntil?dayText(row.validUntil):null,period:'month' as const,purchasable:CHECKOUT_ENABLED}));
}
export async function storagePlanCatalog(){
  return [{id:'free',version:1,gb:1,priceCents:0,currency:'BRL',validFrom:null as string|null,validUntil:null as string|null,period:'unlimited' as const,purchasable:false},...await currentStoragePlans()];
}
export function isPriceConflict(error:unknown):boolean {
  const text=JSON.stringify(error,(_key,value)=>typeof value==='bigint'?String(value):value);
  return !!text && (text.includes('23P01')||text.includes('StoragePlanPrice_no_overlap'));
}
