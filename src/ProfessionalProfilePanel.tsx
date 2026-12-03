import { useEffect, useState } from 'react';
import ProfessionalSignatureSetup from './components/ProfessionalSignatureSetup';
import {
  type VerificationDocumentV1,
  type MyDoctorV1Api,
  type ProfessionalProfileV1,
  type UpsertProfessionalProfileInput,
} from './lib/api-v1';

const COUNCILS: Array<[UpsertProfessionalProfileInput['council'], string]> = [
  ['CRM', 'CRM — Medicina'],
  ['CREFITO', 'CREFITO — Fisioterapia/Terapia Ocupacional'],
  ['CRN', 'CRN — Nutrição'],
  ['COREN', 'COREN — Enfermagem'],
  ['CRO', 'CRO — Odontologia'],
  ['OUTROS', 'Outro conselho profissional'],
];

const UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
];

function fieldClass() {
  return 'mt-1 block w-full min-w-0 max-w-full box-border rounded-xl border border-line bg-white px-3 py-3 text-sm outline-none focus:border-moss-500';
}

function statusLabel(status?: string) {
  switch (status) {
    case 'verified': return 'Profissional verificado';
    case 'pending': return 'Em validação';
    case 'rejected': return 'Validação recusada';
    case 'suspended': return 'Validação suspensa';
    default: return 'Ainda não validado';
  }
}

export default function ProfessionalProfilePanel({ api }: { api: MyDoctorV1Api }) {
  const [profile, setProfile] = useState<ProfessionalProfileV1 | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [profession, setProfession] = useState('');
  const [rqe,setRqe]=useState('');
  const [specialty, setSpecialty] = useState('');
  const [council, setCouncil] = useState<UpsertProfessionalProfileInput['council']>('CRM');
  const [registration, setRegistration] = useState('');
  const [region, setRegion] = useState('');
  const [documents, setDocuments] = useState<VerificationDocumentV1[]>([]);
  const [identityFile, setIdentityFile] = useState<File | null>(null);
  const [councilFile, setCouncilFile] = useState<File | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const current = await api.getProfessionalProfile();
      setProfile(current);
      setDocuments(await api.listVerificationDocuments());
      if (current) {
        setProfession(current.profession ?? '');
        setSpecialty(current.specialty ?? '');
        const first = current.registrations.find(reg=>reg.status==='active')??current.registrations[0];
        if (first) {
          const normalized = COUNCILS.some(([value]) => value === first.council) ? first.council : 'OUTROS';
          setCouncil(normalized as UpsertProfessionalProfileInput['council']);
          setRegistration(first.registration ?? '');
          setRegion(first.region ?? '');setRqe(first.rqe??'');
        }
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível carregar o perfil profissional.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const save = async () => {
    if (!profession.trim()) return setMessage('Informe sua profissão.');
    if (!registration.trim()) return setMessage('Informe o número do registro profissional.');
    if (council !== 'OUTROS' && !region) return setMessage('Informe a UF do registro profissional.');

    setSaving(true);
    setMessage('');
    try {
      const saved = await api.saveProfessionalProfile({
        profession: profession.trim(),
        specialty: specialty.trim() || undefined,
        rqe:council==='CRM'?rqe:undefined,
        council,
        registration: registration.trim(),
        region: region || undefined,
      });
      setProfile(saved);
      for (const [kind, file] of [['identity', identityFile], ['council', councilFile]] as const) { if (file) { await api.uploadVerificationDocument(kind, file); if (kind === 'identity') setIdentityFile(null); else setCouncilFile(null); } }
      setDocuments(await api.listVerificationDocuments());
      setMessage('Cadastro e documentos enviados para análise do administrador.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível salvar o perfil profissional.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <section className="rounded-2xl border border-line bg-card p-5 shadow-lift"><p className="text-sm text-mute">Carregando perfil profissional...</p></section>;
  }

  return <div className="space-y-5">
    <section className="rounded-2xl border border-line bg-card p-5 shadow-lift">
      <p className="text-xs font-bold uppercase tracking-wide text-moss-700">Perfil profissional</p>
      <h2 className="mt-1 font-display text-2xl font-bold text-ink">Usar o MyDoctor como profissional de saúde</h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-mute">Sua conta continua sendo a mesma conta de paciente. A função Clinicar só será liberada depois da confirmação da sua identidade e do registro no conselho profissional.</p>
      <div className="mt-4 rounded-xl border border-line bg-white p-4">
        <strong className="text-sm text-ink">Status: {statusLabel(profile?.verificationStatus)}</strong>
        {profile?.verificationStatus === 'verified' ? <p className="mt-1 text-sm text-moss-700">Seu acesso profissional está habilitado.</p> : <p className="mt-1 text-sm text-mute">Enquanto a validação estiver pendente, você continua usando normalmente seu prontuário pessoal, mas não pode acessar prontuários de terceiros como profissional.</p>}
      </div>
    </section>

    <section className="rounded-2xl border border-line bg-card p-5 shadow-lift">
      <h3 className="font-display text-xl font-bold text-ink">Dados para validação</h3>
      <div className="mt-4 grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
        <label className="min-w-0 text-xs font-bold text-mute">Profissão
          <input value={profession} onChange={(e) => setProfession(e.target.value)} placeholder="Ex.: Médico, Fisioterapeuta, Nutricionista" className={fieldClass()} />
        </label>
        <label className="min-w-0 text-xs font-bold text-mute">Especialidade
          <input value={specialty} onChange={(e) => setSpecialty(e.target.value)} placeholder="Ex.: Cardiologia" className={fieldClass()} />
        </label>
        {council==='CRM'&&<label className="min-w-0 text-xs font-bold text-mute">RQE da especialidade (opcional)
          <input value={rqe} onChange={e=>setRqe(e.target.value.replace(/\D/g,''))} maxLength={12} inputMode="numeric" className={fieldClass()}/>
          {rqe&&<span className="mt-1 block">{profile?.verificationStatus==='verified'&&profile.registrations.some(reg=>reg.council==='CRM'&&reg.status==='active'&&reg.registration===registration&&reg.region===region&&reg.rqe===rqe&&reg.rqeSpecialty===specialty&&reg.rqeVerifiedAt)?'RQE conferido pela administração':'RQE informado, pendente de conferência'}</span>}
        </label>}
        <label className="min-w-0 text-xs font-bold text-mute">Conselho profissional
          <select value={council} onChange={(e) => setCouncil(e.target.value as UpsertProfessionalProfileInput['council'])} className={fieldClass()}>
            {COUNCILS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-xs font-bold text-mute">Número do registro
          <input value={registration} onChange={(e) => setRegistration(e.target.value)} className={fieldClass()} />
        </label>
        <label className="min-w-0 text-xs font-bold text-mute">UF do registro
          <select value={region} onChange={(e) => setRegion(e.target.value)} className={fieldClass()}>
            <option value="">Selecione</option>
            {UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
          </select>
        </label>
        <div className="min-w-0 md:col-span-2">
          <p className="text-xs leading-5 text-mute">Anexe a identidade e o comprovante do conselho profissional. PDF, JPG, PNG ou WEBP, até 3 MB por arquivo e 6 documentos no total. Somente você e a administração podem acessá-los. A aprovação depende da análise do administrador.</p>
        </div>
        <label className="text-xs font-bold text-mute">Documento de identidade (se ainda não estiver no cadastro)<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e => setIdentityFile(e.target.files?.[0] ?? null)} className={fieldClass()} />{identityFile && <span>{identityFile.name}</span>}</label>
        <label className="text-xs font-bold text-mute">Comprovante do conselho<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e => setCouncilFile(e.target.files?.[0] ?? null)} className={fieldClass()} />{councilFile && <span>{councilFile.name}</span>}</label>
        {documents.length > 0 && <div className="md:col-span-2 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="py-2">Documento enviado</th><th>Tipo</th><th>Ações</th></tr></thead><tbody>{documents.map(doc => <tr key={doc.id} className="border-t border-line"><td className="py-2">{doc.filename}</td><td>{doc.kind === 'identity' ? 'Identidade' : 'Conselho'}</td><td><button disabled={saving} type="button" className="mr-3 text-moss-700 underline" onClick={() => void api.openVerificationDocument(doc.id).catch(error => setMessage(error.message))}>Abrir</button><button disabled={saving} type="button" className="text-danger-600" onClick={() => { if (!window.confirm('Remover documento? O cadastro precisará de nova análise.')) return; setSaving(true); void api.removeVerificationDocument(doc.id).then(load).catch(error => setMessage(error.message)).finally(() => setSaving(false)); }}>Remover</button></td></tr>)}</tbody></table></div>}
        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <button type="button" disabled={saving} onClick={() => void save()} className="rounded-xl bg-pine-900 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{saving ? 'Salvando...' : 'Enviar cadastro e documentos para validação'}</button>
          {message && <span className="text-sm text-mute">{message}</span>}
        </div>
      </div>
    </section>
    <ProfessionalSignatureSetup />
  </div>;
}
