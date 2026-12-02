import {useEffect,useState} from 'react';
import type {MyDoctorV1Api} from '../lib/api-v1';
import type {StoragePlanDefinition,StoragePlanDefinitionPage} from '../lib/storage-prices';
const button='min-h-11 rounded-xl border border-line px-3 py-2 text-sm font-bold disabled:opacity-50';
const field='mt-1 block w-full min-w-0 rounded-xl border border-line bg-white px-3 py-2';
type Form={id?:string;version?:number;name:string;gb:string};
export default function AdminStoragePlanCatalog({api,onPrices,onAllPrices,onChanged}:{api:MyDoctorV1Api;onPrices:(plan:StoragePlanDefinition)=>void;onAllPrices:()=>void;onChanged:()=>void}){
  const [filters,setFilters]=useState({q:'',status:'all',page:1}),[data,setData]=useState<StoragePlanDefinitionPage|null>(null);
  const [form,setForm]=useState<Form|null>(null),[confirmation,setConfirmation]=useState<StoragePlanDefinition|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[revision,setRevision]=useState(0);
  useEffect(()=>{const c=new AbortController();setData(null);setError('');void api.listStoragePlanDefinitions(filters,c.signal).then(result=>{if(!c.signal.aborted)setData(result)}).catch(e=>{if(!c.signal.aborted)setError(e.message)});return()=>c.abort()},[api,filters,revision]);
  const run=async(work:()=>Promise<void>)=>{if(busy)return;setBusy(true);setError('');setMessage('');try{await work();setRevision(v=>v+1);onChanged()}catch(e){setError(e instanceof Error?e.message:'Não foi possível salvar.')}finally{setBusy(false)}};
  const pages=data?Math.max(1,Math.ceil(data.total/data.size)):1;
  return <section className="min-w-0 space-y-4 rounded-2xl border border-line bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold">Planos de armazenamento</h3><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={()=>{setForm({name:'',gb:''});setConfirmation(null)}}>Novo plano</button><button type="button" className={button} onClick={onAllPrices}>Consultar preços e vigências</button></div></div>
    <p className="text-sm text-mute">Cada plano tem um nome e uma capacidade. Seus preços ficam em um cadastro separado. Para reajustar, abra Preços do plano e cadastre uma nova vigência.</p>
    <p className="text-sm text-mute">1 GB gratuito permanece incluído na conta. Criar ou editar um plano não altera cotas já liberadas e não gera cobranças.</p>
    {error&&<p role="alert" className="rounded-xl border border-line p-3">{error}</p>}{message&&<p role="status">{message}</p>}
    {form&&<form aria-label={form.id?'Editar plano':'Cadastrar plano'} className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void run(async()=>{
      const gb=Number(form.gb);if(!Number.isInteger(gb)||gb<2||gb>10000)throw Error('Informe a capacidade inteira entre 2 e 10000 GB.');
      await api.saveStoragePlanDefinition({name:form.name.trim(),gb},form.id,form.version);setForm(null);setMessage('Plano salvo. Os preços são definidos em Preços do plano.');
    })}}>
      <label className="text-sm font-bold">Nome do plano<input required minLength={2} maxLength={100} className={field} value={form.name} disabled={busy} onChange={e=>setForm({...form,name:e.target.value})}/></label>
      <label className="text-sm font-bold">Capacidade total (GB)<input required type="number" min={2} max={10000} step={1} className={field} value={form.gb} disabled={busy} onChange={e=>setForm({...form,gb:e.target.value})}/></label>
      {form.id&&<p className="text-sm text-mute sm:col-span-2">A capacidade fica preservada quando o plano tem preços ou está em uso. Nesse caso, crie outro plano para oferecer uma capacidade diferente.</p>}
      <div className="flex gap-2 sm:col-span-2"><button className={button+' bg-pine-900 text-white'} disabled={busy}>Salvar plano</button><button type="button" className={button} disabled={busy} onClick={()=>setForm(null)}>Cancelar</button></div>
    </form>}
    <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Pesquisar plano<input className={field} maxLength={100} value={filters.q} onChange={e=>setFilters(f=>({...f,q:e.target.value,page:1}))}/></label><label className="text-sm">Situação<select className={field} value={filters.status} onChange={e=>setFilters(f=>({...f,status:e.target.value,page:1}))}><option value="all">Todas</option><option value="active">Ativos</option><option value="inactive">Inativos</option></select></label></div>
    {!data&&!error&&<p role="status">Carregando planos…</p>}
    {data&&<><p className="text-sm text-mute">{data.total} plano(s)</p><div className="overflow-x-auto"><table className="w-full text-left text-sm [&_td]:p-2 [&_th]:p-2 [&_tr]:border-b [&_tr]:border-line"><caption className="sr-only">Cadastro de planos</caption><thead><tr>{['Plano','Capacidade','Situação','Ações'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{data.items.map(plan=><tr key={plan.id}><th scope="row">{plan.name}</th><td>{plan.gb} GB</td><td>{plan.active?'Ativo':'Inativo'}</td><td><div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={busy} onClick={()=>onPrices(plan)}>Preços do plano</button><button type="button" className={button} disabled={busy} onClick={()=>{setForm({id:plan.id,version:plan.version,name:plan.name,gb:String(plan.gb)});setConfirmation(null)}}>Editar plano</button><button type="button" className={button} disabled={busy} onClick={()=>{setConfirmation(plan);setForm(null)}}>{plan.active?'Inativar':'Ativar'}</button></div></td></tr>)}</tbody></table></div>
      {!data.total&&<p className="text-sm">Nenhum plano encontrado.</p>}
      {pages>1&&<nav aria-label="Paginação de planos" className="flex flex-wrap items-center gap-3"><button type="button" className={button} disabled={data.page<=1} onClick={()=>setFilters(f=>({...f,page:data.page-1}))}>Anterior</button><span>Página {data.page} de {pages}</span><button type="button" className={button} disabled={data.page>=pages} onClick={()=>setFilters(f=>({...f,page:data.page+1}))}>Próxima</button></nav>}
    </>}
    {confirmation&&<div role="group" aria-label="Confirmar situação do plano" className="space-y-3 rounded-xl border border-line p-3"><p>{confirmation.active?'Inativar':'Ativar'} o plano {confirmation.name}? O histórico e as cotas já liberadas permanecem preservados.</p><div className="flex gap-2"><button type="button" className={button} disabled={busy} onClick={()=>void run(async()=>{await api.archiveStoragePlanDefinition(confirmation,!confirmation.active);setConfirmation(null);setMessage('Situação do plano atualizada.');})}>Confirmar</button><button type="button" className={button} disabled={busy} onClick={()=>setConfirmation(null)}>Cancelar</button></div></div>}
  </section>;
}
