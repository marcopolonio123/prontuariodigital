import AdminStoragePlanCatalog from './AdminStoragePlanCatalog';
import {useEffect,useState} from 'react';
import type {MyDoctorV1Api} from '../lib/api-v1';
import {storageMoney,type StoragePriceRow,type StoragePricePage,type StoragePlanDefinition} from '../lib/storage-prices';
const button='min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-bold disabled:opacity-50';
const field='mt-1 block w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2';
const labels={current:'Vigente',scheduled:'Futuro',expired:'Encerrado',archived:'Arquivado'};
const date=(value:string|null)=>value?value.split('-').reverse().join('/'):'Sem data final';
type Form={id?:string;version?:number;planId:string;amount:string;validFrom:string;validUntil:string};
export default function AdminStoragePricePanel({api}:{api:MyDoctorV1Api}){
  const [filters,setFilters]=useState({planId:'',status:'all',at:'',page:1});
  const [data,setData]=useState<StoragePricePage|null>(null),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[form,setForm]=useState<Form|null>(null);
  const [mode,setMode]=useState<'plans'|'prices'>('plans'),[options,setOptions]=useState<StoragePlanDefinition[]>([]),[optionsRevision,setOptionsRevision]=useState(0);
  useEffect(()=>{const c=new AbortController();void api.getStoragePlanOptions(c.signal).then(items=>{if(!c.signal.aborted)setOptions(items)}).catch(e=>{if(!c.signal.aborted)setError(e.message)});return()=>c.abort()},[api,optionsRevision]);
  const [confirmation,setConfirmation]=useState<StoragePriceRow|null>(null);
  useEffect(()=>{
    const controller=new AbortController();setError('');setData(null);
    void api.listStoragePrices(filters,controller.signal).then(result=>{if(!controller.signal.aborted)setData(result)}).catch(e=>{if(!controller.signal.aborted)setError(e.message)});
    return ()=>controller.abort();
  },[api,filters,revision]);
  const run=async(work:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError('');setMessage('');try{await work();setRevision(v=>v+1)}catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.')}finally{setBusy(false)}};
  const change=(key:'planId'|'status'|'at',value:string)=>setFilters(f=>({...f,[key]:value,page:1}));
  const pages=data?Math.max(1,Math.ceil(data.total/data.size)):1;
  if(mode==='plans')return <AdminStoragePlanCatalog api={api} onPrices={plan=>{setOptions(items=>items.some(p=>p.id===plan.id)?items:[...items,plan]);setFilters(f=>({...f,planId:plan.id,page:1}));setMode('prices');setForm(null)}} onChanged={()=>setOptionsRevision(v=>v+1)} onAllPrices={()=>{setFilters(f=>({...f,planId:'',page:1}));setMode('prices')}}/>;
  return <section className="min-w-0 space-y-4 rounded-2xl border border-line bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold">Preços e vigências dos planos</h3><button type="button" className={button} onClick={()=>setMode('plans')}>Voltar aos planos</button><button type="button" className={button} disabled={busy||!options.length} onClick={()=>{setForm({planId:filters.planId||options[0]?.id||'',amount:'',validFrom:'',validUntil:''});setConfirmation(null)}}>Novo preço</button></div>
    <p className="text-sm text-mute">O administrador define a mensalidade e a vigência de cada plano. A data final está incluída no período. Datas no horário de Brasília.</p>
    <p className="text-sm text-mute">1 GB gratuito incluído na conta. O carrinho registra a escolha; pagamentos ainda não estão disponíveis.</p>
    {error&&<p role="alert" className="rounded-xl border border-line p-3">{error}</p>}{message&&<p role="status">{message}</p>}
    {form&&<form aria-label={form.id?'Editar preço':'Cadastrar preço'} className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void run(async()=>{
      const amount=form.amount.trim();if(!/^\d+(?:[,.]\d{1,2})?$/.test(amount))throw Error('Informe o valor em reais, com até duas casas decimais, sem separador de milhares.');
      const [whole,decimal='']=amount.replace(',','.').split('.');const priceCents=Number(whole)*100+Number(decimal.padEnd(2,'0'));
      if(!Number.isSafeInteger(priceCents)||priceCents>100000000)throw Error('Valor fora do limite permitido.');
      await api.saveStoragePrice({planId:form.planId,priceCents,validFrom:form.validFrom,validUntil:form.validUntil||null},form.id,form.version);
      setForm(null);setMessage('Preço e vigência salvos.');
    })}}>
      <label className="text-sm font-bold">Plano cadastrado<select className={field} disabled={busy||!!form.id} value={form.planId} onChange={e=>setForm({...form,planId:e.target.value})}>{options.map(plan=><option key={plan.id} value={plan.id}>{plan.name} — {plan.gb} GB{plan.active?'':' (inativo)'}</option>)}</select></label>
      <label className="text-sm font-bold">Mensalidade (R$)<input required inputMode="decimal" autoComplete="off" className={field} disabled={busy} value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})}/></label>
      <label className="text-sm font-bold">Início da vigência<input required type="date" min="2000-01-01" max="9999-12-31" className={field} disabled={busy} value={form.validFrom} onChange={e=>setForm({...form,validFrom:e.target.value})}/></label>
      <label className="text-sm font-bold">Fim da vigência (opcional)<input type="date" min={form.validFrom||'2000-01-01'} max="9999-12-31" className={field} disabled={busy} value={form.validUntil} onChange={e=>setForm({...form,validUntil:e.target.value})}/></label>
      <p className="text-sm text-mute sm:col-span-2">Para programar um reajuste, encerre a vigência anterior e cadastre o novo preço a partir do dia seguinte. Períodos do mesmo plano não podem se sobrepor.</p>
      <div className="flex gap-2 sm:col-span-2"><button className={button+' bg-pine-900 text-white'} disabled={busy}>Salvar preço</button><button type="button" className={button} disabled={busy} onClick={()=>setForm(null)}>Cancelar</button></div>
    </form>}
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-sm">Plano<select className={field} value={filters.planId} onChange={e=>change('planId',e.target.value)}><option value="">Todos</option>{options.map(plan=><option key={plan.id} value={plan.id}>{plan.name} — {plan.gb} GB</option>)}</select></label>
      <label className="text-sm">Situação<select className={field} value={filters.status} onChange={e=>change('status',e.target.value)}><option value="all">Todas</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label className="text-sm">Data de referência<input type="date" min="2000-01-01" max="9999-12-31" className={field} value={filters.at} onChange={e=>change('at',e.target.value)}/></label>
    </div>
    {!data&&!error&&<p role="status">Carregando preços…</p>}
    {data&&<><p className="text-sm text-mute">{data.total} registro(s) · Referência: {date(data.referenceDate)}</p>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm [&_td]:p-2 [&_th]:p-2 [&_tr]:border-b [&_tr]:border-line"><caption className="sr-only">Preços e vigências dos planos</caption><thead><tr>{['Plano','Mensalidade','Início','Fim','Situação','Ações'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{data.items.map(row=><tr key={row.id}><th scope="row">{row.planName}<span className="block text-xs font-normal">{row.gb} GB{row.planActive?'':' (plano inativo)'}</span></th><td>{storageMoney(row.priceCents,row.currency)}</td><td>{date(row.validFrom)}</td><td>{date(row.validUntil)}</td><td>{labels[row.status]}</td><td><div className="flex flex-wrap gap-2">{!row.archivedAt&&<button type="button" className={button} disabled={busy} onClick={()=>{setConfirmation(null);setForm({id:row.id,version:row.version,planId:row.planId,amount:(row.priceCents/100).toFixed(2).replace('.',','),validFrom:row.validFrom,validUntil:row.validUntil??''})}}>Editar</button>}<button type="button" className={button} disabled={busy} onClick={()=>{setForm(null);setConfirmation(row)}}>{row.archivedAt?'Restaurar':'Arquivar'}</button></div></td></tr>)}</tbody></table></div>
      {!data.total&&<p className="text-sm">Nenhum preço encontrado. Use Novo preço para cadastrar os valores e as vigências.</p>}
      {pages>1&&<nav aria-label="Paginação de preços" className="flex flex-wrap items-center gap-3"><button type="button" className={button} disabled={data.page<=1} onClick={()=>setFilters(f=>({...f,page:data.page-1}))}>Anterior</button><span>Página {data.page} de {pages}</span><button type="button" className={button} disabled={data.page>=pages} onClick={()=>setFilters(f=>({...f,page:data.page+1}))}>Próxima</button></nav>}
    </>}
    {confirmation&&<div role="group" aria-label="Confirmar alteração do preço" className="space-y-3 rounded-xl border border-line p-3"><p>{confirmation.archivedAt?'Restaurar':'Arquivar'} o preço de {storageMoney(confirmation.priceCents)} do plano {confirmation.planName} ({confirmation.gb} GB)? O histórico será preservado.</p><div className="flex gap-2"><button type="button" className={button} disabled={busy} onClick={()=>void run(async()=>{await api.archiveStoragePrice(confirmation,!!confirmation.archivedAt);setConfirmation(null);setMessage('Cadastro atualizado.');})}>Confirmar</button><button type="button" className={button} disabled={busy} onClick={()=>setConfirmation(null)}>Cancelar</button></div></div>}
  </section>;
}
