import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MyDoctorV1Api, MemedSandboxSession, MemedSandboxRecord } from '../lib/api-v1';

export default function MemedPrescriptionPanel({ api, eventId, disabled, onBusy }: { api: MyDoctorV1Api; eventId?: string; disabled: boolean; onBusy: (busy: boolean) => void }) {
  const [status, setStatus] = useState<{enabled:boolean;reason?:string} | null>(null);
  const [records, setRecords] = useState<MemedSandboxRecord[]>([]);
  const [message, setMessage] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [active, setActive] = useState<{session:MemedSandboxSession;nonce:string}|null>(null);
  const [saving, setSaving] = useState(0);
  const [opening, setOpening] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const busyRef = useRef(onBusy); busyRef.current = onBusy;
  useEffect(() => {
    let live = true;
    void api.getMemedStatus().then(value => { if (live) setStatus(value); }).catch(() => { if (live) setStatus({enabled:false,reason:'Não foi possível consultar a integração Memed.'}); });
    return () => { live = false; };
  }, [api]);
  useEffect(() => {
    let live = true; setRecords([]);
    if (eventId && status?.enabled) void api.listMemedRecords(eventId).then(value => { if (live) setRecords(value); }).catch(() => { if (live) setMessage('Não foi possível consultar os registros de teste.'); });
    return () => { live = false; };
  }, [api,eventId,status?.enabled]);
  useEffect(() => {
    if (!active || !eventId) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const timeout = window.setTimeout(() => setMessage('A sessão Memed expirou. Feche o módulo e abra novamente.'), active.session.expiresIn * 1000);
    let queue = Promise.resolve();
    const listener = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow || event.data?.channel !== 'mydoctor-memed' || event.data?.nonce !== active.nonce) return;
      if (event.data.kind === 'loaded') frame.current?.contentWindow?.postMessage({kind:'initialize',nonce:active.nonce,session:active.session},location.origin);
      else if (event.data.kind === 'error') setMessage('A Memed não concluiu a operação. Confira a disponibilidade do ambiente de homologação.');
      else if (['emitted','deleted'].includes(event.data.kind) && /^\d{1,20}$/.test(String(event.data.prescriptionId))) {
        const {kind,prescriptionId} = event.data;
        setSaving(count => count + 1);
        queue = queue.then(async () => {
          await api.recordMemedEvent(eventId,active.session.sessionId,kind,prescriptionId);
          setRecords(await api.listMemedRecords(eventId));
          setMessage('Registro de homologação sincronizado. A assinatura e a validade sanitária não foram verificadas.');
        }).catch(error => setMessage(error instanceof Error ? error.message : 'Falha ao sincronizar. Não considere a receita registrada.')).finally(() => setSaving(count => count - 1));
      }
    };
    window.addEventListener('message',listener);
    return () => { window.removeEventListener('message',listener); window.clearTimeout(timeout); previousFocus?.focus(); busyRef.current(false); void api.stopMemedSession(eventId,active.session.sessionId).catch(()=>{}); };
  }, [active,api,eventId]);
  async function open() {
    if (!eventId || !acknowledged || disabled || opening) return;
    setOpening(true); setMessage(''); onBusy(true);
    try { const session = await api.startMemedSession(eventId); setActive({session,nonce:crypto.randomUUID()}); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível iniciar a Memed.'); onBusy(false); }
    finally { setOpening(false); }
  }
  const modal = active && createPortal(<div className="fixed inset-0 z-[100] flex flex-col bg-white p-3" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 id={`${id}-title`} className="font-bold">Memed — teste com dados fictícios</h3><button ref={closeButton} type="button" disabled={saving>0} onClick={()=>{setActive(null);onBusy(false);}} className="rounded-lg border border-line px-3 py-2 font-bold">{saving ? 'Sincronizando...' : 'Fechar Memed'}</button></div>
    <p className="mb-2 text-sm text-mute">Não informe dados reais, não conecte certificados reais e não use os documentos para comprar medicamentos.</p>
    {message && <p role="status" className="mb-2 text-sm">{message}</p>}
    <iframe key={active.nonce} ref={frame} onLoad={()=>frame.current?.contentWindow?.postMessage({kind:'initialize',nonce:active.nonce,session:active.session},location.origin)} title="Prescrição fictícia Memed" src={`/memed-sandbox.html#${active.nonce}`} referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border border-line" />
  </div>,document.body);
  return <div className="mt-3 rounded-xl border border-line bg-paper p-3">
    <strong className="text-sm">Integração Memed — homologação</strong>
    <p className="mt-1 text-xs text-mute">O teste usa um médico e um paciente fictícios, sem copiar os dados ou o texto deste atendimento para a Memed.</p>
    {status?.enabled ? <><label className="mt-2 flex items-start gap-2 text-xs"><input type="checkbox" checked={acknowledged} onChange={event=>setAcknowledged(event.target.checked)} />Usarei somente dados fictícios e entendo que o teste não emite receita válida.</label><button type="button" disabled={disabled||opening||!eventId||!acknowledged} onClick={()=>void open()} className="mt-2 rounded-lg bg-pine-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{opening?'Conectando...':'Abrir Memed (teste)'}</button>{(!eventId||disabled)&&<p className="mt-1 text-xs text-mute">Salve o atendimento e os anexos antes de abrir a Memed.</p>}</> : <p className="mt-2 text-xs text-mute">{status?.reason ?? 'Verificando configuração...'}</p>}
    {!active && message && <p role="status" className="mt-2 text-xs">{message}</p>}
    {records.length>0 && <ul className="mt-2 space-y-1 text-xs">{records.map(record=><li key={record.id}>Teste #{record.prescriptionId} — {record.status==='deleted'?'exclusão informada pela Memed':'vínculo confirmado pela Memed'} · assinatura não verificada</li>)}</ul>}
    {modal}
  </div>;
}
