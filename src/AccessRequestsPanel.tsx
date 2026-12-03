import { ACCESS_SECTIONS, ALL_ACCESS_SECTIONS, sectionLabels } from './lib/access-sections';
import PaginatedList from './components/PaginatedList';
import { useEffect, useState } from 'react';
import type { IncomingAccessRequestV1, MyDoctorV1Api } from './lib/api-v1';
const field = 'mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm';
function statusLabel(status: string) { return ({ approved: 'Autorizado', rejected: 'Recusado', expired: 'Expirado', revoked: 'Revogado', pending: 'Aguardando sua decisão' } as Record<string,string>)[status] || status; }
function tomorrow() { const date = new Date(Date.now() + 86400000); date.setMinutes(date.getMinutes() - date.getTimezoneOffset()); return date.toISOString().slice(0,16); }
function ProfessionalIdentity({ item, compact = false }: { item: IncomingAccessRequestV1; compact?: boolean }) {
  const name = item.practitionerName || item.requesterName;
  const initials = name.trim().split(/\s+/).filter(Boolean).slice(0,2).map(part => part[0]).join('').toUpperCase();
  return <div className="flex min-w-0 items-start gap-3">
    <span aria-hidden="true" className={`${compact ? 'h-10 w-10 text-sm' : 'h-12 w-12 text-base'} flex shrink-0 items-center justify-center rounded-xl bg-moss-100 font-bold text-moss-800`}>{initials}</span>
    <div className="min-w-0">
      {!compact && <p className="text-[10px] font-bold uppercase tracking-wider text-moss-700">Profissional solicitante</p>}
      <h4 className={`${compact ? 'text-sm' : 'mt-1 text-lg'} break-words font-bold text-ink`}>{name}</h4>{item.assistantName&&<p className="mt-1 text-xs text-mute">Solicitação enviada por atendente: {item.assistantName}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2"><span className="rounded-md bg-moss-100 px-2.5 py-1 text-xs font-bold text-moss-800">{item.profession || 'Profissional de saúde'}</span>{item.specialty && <span className="text-sm font-semibold text-ink">{item.specialty}</span>}</div>
      {item.registrations.length > 0 && <p className="mt-2 text-xs font-semibold text-mute">{item.registrations.map(reg => `${reg.council} ${reg.registration}${reg.region ? '/' + reg.region : ''}`).join(' · ')}</p>}
    </div>
  </div>;
}
function SectionPicker({ value, onChange, disabled }: { value: string[]; onChange: (next: string[]) => void; disabled: boolean }) {
  return <fieldset disabled={disabled} className="access-section-picker mt-3 rounded-lg border border-line p-3"><legend className="px-1 text-sm font-bold">Seções que o profissional pode consultar</legend>
    <label className="access-section-option flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={value.length === ALL_ACCESS_SECTIONS.length} onChange={e => onChange(e.target.checked ? [...ALL_ACCESS_SECTIONS] : [])} className="h-4 w-4 shrink-0" /><span>Permitir todas as seções</span></label>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{ACCESS_SECTIONS.map(([key,label]) => <label key={key} className="access-section-option flex items-start gap-2 text-sm"><input type="checkbox" checked={value.includes(key)} onChange={e => onChange(e.target.checked ? [...value,key] : value.filter(s => s !== key))} className="mt-0.5 h-4 w-4 shrink-0" /><span>{label}</span></label>)}</div>
    <p className="mt-3 text-xs text-mute">Anexos exigem também a liberação da seção em que foram registrados. Esta escolha controla a consulta; o profissional pode registrar e enviar seu próprio atendimento para sua aprovação.</p>
  </fieldset>;
}
export default function AccessRequestsPanel({ api }: { api: MyDoctorV1Api }) {
  const [items, setItems] = useState<IncomingAccessRequestV1[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [message, setMessage] = useState('');
  const [choices, setChoices] = useState<Record<string, { duration: 'indefinite' | 'until'; until: string; sections: string[] }>>({});
  const [editingId, setEditingId] = useState('');
  const [errors, setErrors] = useState<Record<string,string>>({});
  const load = async () => { setLoading(true); try { setItems(await api.listIncomingAccessRequests()); } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível carregar as solicitações.'); } finally { setLoading(false); } };
  useEffect(() => { void load(); }, [api]);
  const choice = (id: string) => choices[id] ?? { duration: 'until' as const, until: tomorrow(), sections: [...ALL_ACCESS_SECTIONS] };
  const decide = async (item: IncomingAccessRequestV1, decision: 'approve' | 'reject') => {
    if (busyId) return;
    const selected = choice(item.id); const end = new Date(selected.until);
    if (decision === 'approve' && !selected.sections.length) { setErrors(previous => ({ ...previous, [item.id]: 'Selecione ao menos uma seção.' })); return; }
    if (decision === 'approve' && selected.duration === 'until' && (!Number.isFinite(end.getTime()) || end.getTime() <= Date.now())) { setErrors(previous => ({ ...previous, [item.id]: 'Escolha uma data e horário no futuro.' })); return; }
    setBusyId(item.id); setMessage(''); setErrors(previous => ({ ...previous, [item.id]: '' }));
    try {
      await api.decideAccessRequest(item.id, decision, undefined, decision === 'approve' ? selected.duration : undefined, decision === 'approve' && selected.duration === 'until' ? end.toISOString() : undefined, decision === 'approve' ? selected.sections : undefined);
      setMessage(decision === 'reject' ? 'Solicitação recusada.' : '');
      await load();
    } catch (error) { setErrors(previous => ({ ...previous, [item.id]: error instanceof Error ? error.message : 'Não foi possível registrar sua decisão.' })); }
    finally { setBusyId(''); }
  };
  const revoke = async (item: IncomingAccessRequestV1) => {
    if (busyId || !window.confirm(`Revogar agora o acesso de ${item.practitionerName || item.requesterName}?`)) return;
    setBusyId(item.id); setErrors(previous => ({ ...previous, [item.id]: '' }));
    try { await api.revokePatientAccess(item.id); setMessage('Acesso revogado. O profissional não pode mais acessar este prontuário por esta autorização.'); await load(); }
    catch (error) { setErrors(previous => ({ ...previous, [item.id]: error instanceof Error ? error.message : 'Não foi possível revogar.' })); }
    finally { setBusyId(''); }
  };
  const startEdit = (item: IncomingAccessRequestV1) => {
    const until = item.grantValidUntil ? new Date(item.grantValidUntil) : null;
    if (until) until.setMinutes(until.getMinutes() - until.getTimezoneOffset());
    setChoices(previous => ({ ...previous, [item.id]: { duration: item.grantValidUntil ? 'until' : 'indefinite', until: until?.toISOString().slice(0,16) ?? tomorrow(), sections: item.grantedSections ?? [...ALL_ACCESS_SECTIONS] } }));
    setEditingId(item.id);
  };
  const saveAuthorization = async (item: IncomingAccessRequestV1) => {
    if (busyId) return;
    const selected = choice(item.id), end = new Date(selected.until);
    if (!selected.sections.length || (selected.duration === 'until' && (!Number.isFinite(end.getTime()) || end.getTime() <= Date.now()))) {
      setErrors(previous => ({ ...previous, [item.id]: 'Selecione ao menos uma seção e confira a data e horário do término.' })); return;
    }
    setBusyId(item.id); setErrors(previous => ({ ...previous, [item.id]: '' }));
    try { await api.updateAccessAuthorization(item.id, selected.sections, selected.duration, selected.duration === 'until' ? end.toISOString() : undefined); setEditingId(''); setMessage('Autorização atualizada.'); await load(); }
    catch (error) { setErrors(previous => ({ ...previous, [item.id]: error instanceof Error ? error.message : 'Não foi possível alterar a autorização.' })); }
    finally { setBusyId(''); }
  };
  const pending = items.filter(item => item.status === 'pending'); const decided = items.filter(item => item.status !== 'pending');
  return <div className="space-y-4">
    <section className="rounded-xl border border-line bg-card p-4">
      <h2 className="text-xl font-bold">Autorização de acesso ao seu prontuário</h2>
      <p className="mt-2 text-sm text-mute">Você decide quem pode acessar, quais seções pode consultar e por quanto tempo. Altere ou revogue as autorizações aqui.</p>
      <button disabled={loading || Boolean(busyId)} type="button" onClick={() => void load()} className="mt-3 rounded-lg border border-line px-3 py-2 text-sm">Atualizar</button>
      {message && <p role="status" className="mt-3 rounded-lg bg-paper p-3 text-sm">{message}</p>}
      {loading && <p role="status" className="mt-3 text-sm text-mute">Carregando solicitações...</p>}
    </section>
    <section className="rounded-xl border border-line bg-card p-4"><h3 className="font-bold">Aguardando sua decisão</h3>
      {!loading && !pending.length && <p className="mt-3 text-sm text-mute">Nenhuma solicitação pendente.</p>}
      <PaginatedList items={pending} label="Registros">{pageRows=>(<>{pageRows.map(item => <article key={item.id} className="mt-3 rounded-lg border border-line bg-white p-4">
        <div className="-mx-4 -mt-4 rounded-t-lg border-b border-line bg-moss-50/50 p-4"><ProfessionalIdentity item={item} /></div>
        <div className="mt-3 grid gap-3 rounded-lg bg-paper p-3 sm:grid-cols-2"><div><p className="text-[10px] font-bold uppercase tracking-wide text-mute">Prontuário solicitado</p><p className="mt-1 text-sm font-semibold text-ink">{item.patientName}</p></div><div><p className="text-[10px] font-bold uppercase tracking-wide text-mute">Solicitação enviada</p><p className="mt-1 text-sm text-ink">{new Date(item.requestedAt).toLocaleString('pt-BR')}</p></div></div>
        <p className="mt-3 text-xs text-mute">O profissional poderá consultar somente as seções selecionadas durante o período autorizado, além de registrar o próprio atendimento.</p>
        <SectionPicker disabled={Boolean(busyId)} value={choice(item.id).sections} onChange={sections => setChoices(previous => ({ ...previous, [item.id]: { ...choice(item.id), sections } }))} />
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold">Duração do acesso<select value={choice(item.id).duration} onChange={event => setChoices(previous => ({ ...previous, [item.id]: { ...choice(item.id), duration: event.target.value as 'indefinite' | 'until' } }))} className={field}><option value="until">Até data e horário</option><option value="indefinite">Tempo indeterminado</option></select></label>
          {choice(item.id).duration === 'until' && <label className="text-xs font-bold">Autorizar até (seu horário local)<input type="datetime-local" value={choice(item.id).until} onChange={event => setChoices(previous => ({ ...previous, [item.id]: { ...choice(item.id), until: event.target.value } }))} className={field} /></label>}
        </div>
        <p className="mt-2 text-xs text-mute">{choice(item.id).duration === 'indefinite' ? 'O acesso continuará ativo até você revogá-lo ou o profissional perder a validação.' : 'O acesso será bloqueado automaticamente no horário escolhido. Você também pode revogar antes.'}</p>
        {errors[item.id] && <p role="alert" className="mt-3 rounded-lg bg-paper p-3 text-sm">{errors[item.id]}</p>}
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={Boolean(busyId)} onClick={() => void decide(item,'approve')} className="rounded-lg bg-pine-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{busyId === item.id ? 'Processando...' : 'Autorizar acesso'}</button><button type="button" disabled={Boolean(busyId)} onClick={() => void decide(item,'reject')} className="rounded-lg border border-line px-4 py-2 text-sm text-danger-600 disabled:opacity-50">Recusar</button></div>
      </article>)}</>)}</PaginatedList>
    </section>
    {decided.length > 0 && <section className="rounded-xl border border-line bg-card p-4"><h3 className="font-bold">Autorizações e histórico</h3>
      <PaginatedList items={decided} label="Registros">{pageRows=>(<>{pageRows.map(item => <article key={item.id} className="mt-3 rounded-lg border border-line p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><ProfessionalIdentity item={item} compact /><p className="mt-3 text-xs text-mute">Paciente: <span className="font-semibold text-ink">{item.patientName}</span> · <span className="font-bold text-moss-800">{statusLabel(item.status)}</span></p>{item.status === 'approved' && <p className="mt-1 text-xs text-mute">{item.grantValidUntil ? `Até ${new Date(item.grantValidUntil).toLocaleString('pt-BR')}` : 'Tempo indeterminado'}</p>}</div>{item.status === 'approved' && <button type="button" disabled={Boolean(busyId)} onClick={() => startEdit(item)} className="rounded-lg border border-line px-3 py-2 text-sm">Alterar autorização</button>}{item.status === 'approved' && <button type="button" disabled={Boolean(busyId)} onClick={() => void revoke(item)} className="rounded-lg border border-line px-3 py-2 text-sm text-danger-600 disabled:opacity-50">{busyId === item.id ? 'Revogando...' : 'Revogar acesso'}</button>}</div>
        {item.status === 'approved' && <p className="mt-3 text-xs text-mute"><strong>Seções autorizadas:</strong> {sectionLabels(item.grantedSections ?? ALL_ACCESS_SECTIONS)}</p>}
        {editingId === item.id && item.status === 'approved' && <div className="mt-3 border-t border-line pt-3">
          <SectionPicker disabled={Boolean(busyId)} value={choice(item.id).sections} onChange={sections => setChoices(previous => ({ ...previous, [item.id]: { ...choice(item.id), sections } }))} />
          <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold">Duração do acesso<select className={field} value={choice(item.id).duration} onChange={e => setChoices(previous => ({ ...previous, [item.id]: { ...choice(item.id), duration: e.target.value as 'until' | 'indefinite' } }))}><option value="until">Até data e horário</option><option value="indefinite">Tempo indeterminado</option></select></label>
          {choice(item.id).duration === 'until' && <label className="text-xs font-bold">Autorizar até (seu horário local)<input type="datetime-local" className={field} value={choice(item.id).until} onChange={e => setChoices(previous => ({ ...previous, [item.id]: { ...choice(item.id), until: e.target.value } }))} /></label>}</div>
          <div className="mt-3 flex gap-2"><button type="button" disabled={Boolean(busyId)} onClick={() => void saveAuthorization(item)} className="rounded-lg bg-pine-900 px-4 py-2 text-sm font-bold text-white">Salvar autorização</button><button type="button" disabled={Boolean(busyId)} onClick={() => setEditingId('')} className="rounded-lg border border-line px-4 py-2 text-sm">Cancelar</button></div>
        </div>}
        {errors[item.id] && <p role="alert" className="mt-2 text-sm text-danger-600">{errors[item.id]}</p>}
      </article>)}</>)}</PaginatedList>
    </section>}
  </div>;
}



