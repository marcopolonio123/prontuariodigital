import assert from 'node:assert/strict';
import express from 'express';
import {parseProviderPolicy,openProviderSession,providerOrder,UnavailableBeforeSession,providerCapabilities} from '../dist/prescription-provider-policy.js';
import {prescriptionProviderAdminRouter} from '../dist/prescription-provider-admin.js';

const initial={version:1,enabled:true,automaticFailover:false,providers:[{id:'memed',enabled:true,priority:1},{id:'prescreve',enabled:true,priority:2},{id:'prescri',enabled:false,priority:3}]};
const choices=parseProviderPolicy(initial);
assert.throws(()=>parseProviderPolicy({...initial,providers:[initial.providers[0],initial.providers[0],initial.providers[2]]}));
assert.throws(()=>parseProviderPolicy({...initial,providers:initial.providers.map(row=>({...row,priority:1}))}));
assert.throws(()=>parseProviderPolicy({...initial,providers:initial.providers.map(row=>({...row,id:[row.id]}))}));
assert.throws(()=>parseProviderPolicy({...initial,enabled:'true'}));
assert.throws(()=>parseProviderPolicy({...initial,version:0}));
assert.equal(parseProviderPolicy({...initial,API_KEY:'do-not-store'}).API_KEY,undefined);
let called=[];
const adapters={memed:{ready:true,open:async()=>{called.push('memed');return'memed-session'}},prescreve:{ready:true,open:async()=>{called.push('prescreve');return'prescreve-session'}}};
assert.equal((await openProviderSession(choices,adapters)).provider,'memed');assert.deepEqual(called,['memed']);
called=[];const fail={...adapters,memed:{ready:true,open:async()=>{called.push('memed');throw new UnavailableBeforeSession()}}};
await assert.rejects(()=>openProviderSession(choices,fail));assert.deepEqual(called,['memed']);
called=[];assert.equal((await openProviderSession({...choices,automaticFailover:true},fail)).provider,'prescreve');assert.deepEqual(called,['memed','prescreve']);
called=[];await assert.rejects(()=>openProviderSession({...choices,automaticFailover:true},{...fail,memed:{ready:true,open:async()=>{called.push('memed');throw Error('signature outcome unknown')}}}));assert.deepEqual(called,['memed'],'Ambiguous outcomes must never switch provider');
assert.throws(()=>providerOrder({...choices,enabled:false},adapters));
assert.throws(()=>providerOrder({...choices,providers:choices.providers.map(row=>({...row,enabled:false}))},adapters));
assert.throws(()=>providerOrder(choices,{...adapters,memed:{...adapters.memed,ready:false}}));
assert.equal(providerOrder({...choices,automaticFailover:true},{...adapters,memed:{...adapters.memed,ready:false}})[0].id,'prescreve');
const capabilities=providerCapabilities({});assert.equal(capabilities.prescreve.configured,false);assert.equal(capabilities.prescri.implemented,false);

let row={id:'prescriptions',...initial,updatedBy:null,updatedAt:new Date()}, revisions=[];
const db={prescriptionProviderConfig:{findUnique:async()=>structuredClone(row),updateMany:async({where,data})=>{
 if(row.version!==where.version)return{count:0};row={...row,...data,version:row.version+1};return{count:1};
}},prescriptionProviderRevision:{create:async({data})=>{revisions.push({id:'audit-'+data.version,...data,createdAt:new Date()});},findMany:async()=>revisions},$transaction:async fn=>fn(db)};
const auth=(req,res,next)=>{
 if(req.headers.authorization==='Bearer admin'){req.actor={id:'admin-id',name:'Administrador teste'};return next()}
 return res.status(req.headers.authorization?403:401).json({error:'restricted'});
};
const app=express();app.use(express.json());app.use(prescriptionProviderAdminRouter(db,auth,{}));
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}/admin/prescription-providers`;
async function call(body,token='admin',suffix=''){const response=await fetch(base+suffix,{method:body?'PUT':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')}}
try{
 assert.equal((await call(null,null)).status,401);assert.equal((await call(null,'doctor')).status,403);
 const got=await call();assert.equal(got.status,200);assert.match(got.cache,/no-store/);assert.equal(got.body.selectedProvider,null);
 const saved=await call({...initial,enabled:false,secretKey:'do-not-store'});assert.equal(saved.status,200);assert.equal(saved.body.version,2);assert.equal(saved.body.enabled,false);
 assert.equal(revisions.length,1);assert.equal(revisions[0].actorId,'admin-id');assert.ok(!JSON.stringify(revisions).includes('do-not-store'));
 assert.equal((await call(initial)).status,409);assert.equal(revisions.length,1);
 assert.equal((await call({...initial,version:2,providers:[{id:'memed',enabled:true,priority:1}]})).status,400);
 assert.equal((await call(null,'doctor','/history')).status,403);
 assert.equal((await call(null,'admin','/history')).body.length,1);
 console.log('Provider settings: admin-only API, validation, optimistic version, audit, priority, global/provider switches, eligible routing and pre-session-only fallback passed.');
}finally{server.close()}
