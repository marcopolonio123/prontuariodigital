export interface StoragePriceInput {gb:number;priceCents:number;validFrom:string;validUntil:string|null}
export interface StoragePlan extends StoragePriceInput {id:string;version:number;currency:string;period:'month';purchasable:boolean}
export interface StoragePriceRow extends StoragePriceInput {id:string;version:number;currency:string;status:'current'|'scheduled'|'expired'|'archived';archivedAt:string|null}
export interface StoragePricePage {items:StoragePriceRow[];page:number;size:number;total:number;referenceDate:string}
export const storageMoney=(cents:number,currency='BRL')=>new Intl.NumberFormat('pt-BR',{style:'currency',currency}).format(cents/100);
