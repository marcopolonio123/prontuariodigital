export interface StoragePriceInput {planId:string;priceCents:number;validFrom:string;validUntil:string|null}
export interface StoragePlan extends StoragePriceInput {gb:number;name:string;id:string;version:number;currency:string;period:'month';purchasable:boolean}
export interface StoragePriceRow extends StoragePriceInput {gb:number;planName:string;planActive:boolean;id:string;version:number;currency:string;status:'current'|'scheduled'|'expired'|'archived';archivedAt:string|null}
export interface StoragePricePage {items:StoragePriceRow[];page:number;size:number;total:number;referenceDate:string}
export const storageMoney=(cents:number,currency='BRL')=>new Intl.NumberFormat('pt-BR',{style:'currency',currency}).format(cents/100);

export interface StoragePlanDefinition {id:string;name:string;gb:number;active:boolean;version:number}
export interface StoragePlanDefinitionPage {items:StoragePlanDefinition[];page:number;size:number;total:number}
