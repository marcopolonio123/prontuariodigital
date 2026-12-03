import { useId, useState } from 'react';
import type { ProfessionalProfileV1 } from '../lib/api-v1';

/** Preparation only. Never produces an unsigned document presented as an issued prescription. */
export default function MedicalPrescriptionDraft({ patientName, profile, value, onChange, disabled }: {
  patientName: string;
  profile: ProfessionalProfileV1 | null;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const registration = profile?.registrations.find(item => item.council === 'CRM' && item.status === 'active');
  if (!profile?.active || !registration) return null;

  return <div className="mt-2">
    <button type="button" disabled={disabled} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(current => !current)}
      className="rounded-lg border border-moss-500 px-3 py-2 text-sm font-bold text-moss-800 disabled:opacity-50">
      Receita médica
    </button>
    {open && <section id={id} aria-label="Preparar receita médica" className="mt-3 space-y-3 rounded-xl border border-line bg-paper p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h5 className="font-bold text-ink">Preparar receita médica</h5>
        <span className="rounded bg-white px-2 py-1 text-xs font-bold text-mute">Rascunho — sem validade para dispensação</span>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-mute">Paciente</dt><dd className="break-words">{patientName}</dd></div>
        <div><dt className="text-xs text-mute">Médico</dt><dd className="break-words">{profile.name} · CRM {registration.registration}/{registration.region}</dd></div>
      </dl>
      <label className="block text-xs font-bold text-mute">Medicamentos, apresentação, dose, via, frequência, duração e quantidade
        <textarea rows={6} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}
          className="mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm font-normal text-ink" />
      </label>
      <p className="text-xs text-mute">Este texto é o mesmo do campo de prescrições. Use “Salvar atendimento” para gravá-lo no prontuário.</p>
      <p className="text-sm text-ink">A emissão digital ainda não está disponível. Para medicamentos controlados, será necessário concluir a assinatura pessoal ICP-Brasil e a integração de receituário correspondente ao SNCR.</p>
      <button type="button" disabled aria-describedby={`${id}-pending`} className="rounded-lg bg-pine-900 px-3 py-2 text-sm font-bold text-white opacity-50">Emitir e assinar receita</button>
      <p id={`${id}-pending`} className="text-xs text-mute">Emissão indisponível neste ambiente. Nenhuma receita foi emitida ou assinada.</p>
      <div className="space-y-2 border-t border-line pt-3">
        <h6 className="text-sm font-bold text-ink">Entrega e conferência da receita</h6>
        <p id={`${id}-delivery`} className="text-xs text-mute">Disponíveis após a emissão e a validação da assinatura. O download preservará o arquivo original assinado. A impressão será uma representação para conferência e não substituirá o original eletrônico.</p>
        <div className="flex flex-wrap gap-2">
          {['Baixar original assinado', 'Imprimir receita', 'Consultar receita'].map(label => <button key={label} type="button" disabled aria-describedby={`${id}-delivery`} className="rounded-lg border border-line px-3 py-2 text-sm font-semibold opacity-50">{label}</button>)}
        </div>
        <p className="text-xs text-mute">Farmácias e drogarias poderão conferir a receita específica, sem acesso ao seu prontuário. O QR Code regulamentar direcionará à consulta no SNCR quando aplicável. Consultar, baixar ou imprimir não registra a dispensação.</p>
      </div>
      <button type="button" onClick={() => setOpen(false)} className="block text-sm font-semibold text-moss-800 underline">Fechar preparação</button>
    </section>}
  </div>;
}
