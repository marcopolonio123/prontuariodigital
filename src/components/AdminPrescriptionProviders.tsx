import { useEffect, useState } from 'react';
import type { MyDoctorV1Api, PrescriptionProviderSettings, PrescriptionProviderId, PrescriptionProviderRevision } from '../lib/api-v1';

export default function AdminPrescriptionProviders({api}:{api:MyDoctorV1Api}) {
  const [saved,setSaved]=useState<PrescriptionProviderSettings|null>(null);
  const [draft,setDraft]=useState<PrescriptionProviderSettings|null>(null);
  const [history,setHistory]=useState<PrescriptionProviderRevision[]>([]);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(false);
  async function load(){
    setBusy(true);setMessage('');
    try {const data=await api.getPrescriptionProviders();setSaved(data);setDraft(data);setHistory(await api.getPrescriptionProviderHistory());setError(false);}
    catch(e){setMessage(e instanceof Error?e.message:'Não foi possível carregar.');setError(true);}
    finally{setBusy(false);}
  }
  useEffect(()=>{void load()},[api]);
  const dirty=!!saved&&!!draft&&JSON.stringify({enabled:saved.enabled,automaticFailover:saved.automaticFailover,providers:saved.providers})!==JSON.stringify({enabled:draft.enabled,automaticFailover:draft.automaticFailover,providers:draft.providers});
  function move(id:PrescriptionProviderId,delta:number){
    if(!draft)return;
    const rows=[...draft.providers].sort((a,b)=>a.priority-b.priority),index=rows.findIndex(row=>row.id===id),next=index+delta;
    if(next<0||next>=rows.length)return;
    [rows[index],rows[next]]=[rows[next],rows[index]];
    setDraft({...draft,providers:rows.map((row,i)=>({...row,priority:i+1}))});
  }
  async function save(){
    if(!draft||busy)return;setBusy(true);setMessage('');
    try {const result=await api.savePrescriptionProviders(draft);setSaved(result);setDraft(result);setError(false);setMessage('Configuração salva. A alteração vale para novas prescrições.');try{setHistory(await api.getPrescriptionProviderHistory())}catch{setMessage('Configuração salva. Não foi possível atualizar o histórico.')}}
    catch(e){setMessage(e instanceof Error?e.message:'Não foi possível salvar.');setError(true);}
    finally{setBusy(false)}
  }
  return <section className="space-y-4 rounded-2xl border border-line bg-card p-4 shadow-lift sm:p-5">
    <div className="flex flex-wrap justify-between gap-3"><div><p className="text-xs font-bold uppercase text-moss-700">Configurações · Administração</p><h2 className="font-display text-xl font-bold">Provedores de receitas</h2></div><button type="button" disabled={busy} onClick={()=>{if(dirty&&!window.confirm('Descartar alterações não salvas e recarregar?'))return;void load()}} className="rounded-lg border border-line px-3 py-2 text-sm">Recarregar</button></div>
    <p className="text-sm text-mute">Ligue um ou mais provedores e organize a preferência. Chaves e certificados são configurados no servidor, nunca nesta tela.</p>
    <p className="text-xs text-mute">Nesta versão, o controle abre apenas o módulo de homologação. Emissão real e assinatura em produção continuam indisponíveis.</p>
    {message&&<p role={error?'alert':'status'} className="rounded-lg bg-paper p-3 text-sm">{message}</p>}
    {draft&&<>
      <fieldset disabled={busy} className="space-y-4">
        <label className="flex items-start gap-2 text-sm font-bold"><input type="checkbox" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.target.checked})}/>Habilitar emissão por provedores</label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={draft.automaticFailover} onChange={e=>setDraft({...draft,automaticFailover:e.target.checked})}/>Tentar o próximo provedor antes de iniciar uma nova prescrição, se o prioritário estiver indisponível</label>
        <p className="text-xs text-mute">Com a alternativa desligada, somente o primeiro provedor ligado será usado. Uma receita já iniciada permanece no provedor original, inclusive para assinatura, consulta e sincronização.</p>
        <ol className="space-y-3">{[...draft.providers].sort((a,b)=>a.priority-b.priority).map((row,index)=>{
          const capability=draft.capabilities.find(item=>item.id===row.id)!;
          return <li key={row.id} className="rounded-xl border border-line bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={row.enabled} onChange={e=>setDraft({...draft,providers:draft.providers.map(item=>item.id===row.id?{...item,enabled:e.target.checked}:item)})}/>{row.priority}º · {capability.name} — {row.enabled?'ligado':'desligado'}</label><div className="flex gap-2"><button type="button" disabled={index===0} onClick={()=>move(row.id,-1)} aria-label={`Priorizar ${capability.name}`} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40">Subir</button><button type="button" disabled={index===draft.providers.length-1} onClick={()=>move(row.id,1)} aria-label={`Reduzir prioridade de ${capability.name}`} className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40">Descer</button></div></div>
            <p className="mt-2 text-xs text-mute">{capability.reason}</p>
            <p className="mt-1 text-xs font-semibold">{!capability.implemented?'Apenas preferência cadastrada — integração pendente':capability.configured?'Configuração de teste pronta — disponibilidade externa não verificada':'Configuração pendente no servidor'}</p>
          </li>;
        })}</ol>
      </fieldset>
      <p className="rounded-lg bg-paper p-3 text-xs">Neste momento, somente a Memed tem conector de homologação. Ligar Prescreve ou Prescri salva a preferência, mas não cria uma integração. A troca entre dois provedores reais dependerá de implementar e configurar o segundo conector.</p>
      <p className="text-xs text-mute">Última configuração salva: versão {saved?.version}. Candidato configurado: {saved?.selectedProvider??'nenhum'}. Isto não comprova disponibilidade externa nem habilita produção.</p>
      <button type="button" disabled={busy||!dirty} onClick={()=>void save()} className="rounded-xl bg-pine-900 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{busy?'Processando...':'Salvar configuração'}</button>
      {dirty&&<p className="text-xs text-mute">Alterações ainda não salvas.</p>}
      <details className="border-t border-line pt-3"><summary className="cursor-pointer text-sm font-bold">Histórico das últimas alterações</summary>{history.length?<ul className="mt-2 space-y-2">{history.map(item=><li key={item.id} className="rounded-lg bg-paper p-3 text-xs">Versão {item.version} · {item.actorName} · {new Date(item.createdAt).toLocaleString('pt-BR')}<p>Emissão {item.snapshot.enabled?'ligada':'desligada'} · alternativa {item.snapshot.automaticFailover?'ligada':'desligada'}</p><p>{item.snapshot.providers.map(row=>`${row.priority}º ${row.id}: ${row.enabled?'ligado':'desligado'}`).join(' · ')}</p></li>)}</ul>:<p className="mt-2 text-xs">Nenhuma alteração administrativa registrada.</p>}</details>
    </>}
    {!draft&&busy&&<p role="status">Carregando configurações...</p>}
  </section>;
}
