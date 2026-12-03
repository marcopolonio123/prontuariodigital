import { adminCatalogs, adminDestinations, isAdminCatalog, isAdminDestination, type AdminDestination } from './lib/admin-navigation';
import AdminPrescriptionProviders from './components/AdminPrescriptionProviders';
import AdminCatalogPanel from './components/AdminCatalogPanel';
import AdminIntegrationsPanel from './components/AdminIntegrationsPanel';
import { AdminAccountsPanel, AdminHealthPanel, AdminStoragePlansPanel } from './components/AdminInsights';
import TutorRequestsPanel from './components/TutorRequestsPanel';
import SessionIdentity from './components/SessionIdentity';
import {ProfessionalTeam,StaffWorkspace} from './components/ProfessionalStaff';
import AlertCenter from './components/AlertCenter';
import { useEffect, useMemo, useState } from 'react';
import ProfessionalAgenda from './components/ProfessionalAgenda';
import IdentificationHistoryPanel from './IdentificationHistoryPanel';
import PublicUtilityPanel from './PublicUtilityPanel';
import { NavigationIcon } from './components/DashboardNavigation';
import { ProfessionalLocationsPage } from './components/ProfessionalLocations';
import ProfessionalAdminPanel from './ProfessionalAdminPanel';
import AccessRequestsPanel from './AccessRequestsPanel';
import ClinicarPanel from './ClinicarPanel';
import ConsultationConfirmationsPanel from './ConsultationConfirmationsPanel';
import ProfessionalConsultationWorkspace from './ProfessionalConsultationWorkspace';
import ProfessionalProfilePanel from './ProfessionalProfilePanel';
import V1PreviewApp from './V1PreviewApp';
import RecordDictationEnhancer from './components/RecordDictationEnhancer';
import {
  MyDoctorV1Api,
  defaultV1ApiUrl,
  readV1SessionToken,
  subscribeV1SessionToken,
} from './lib/api-v1';

type ShellView = AdminDestination | 'professional-team' | 'staff-workspace' | 'professional-agenda' | 'identification-history' | 'utility' | 'app' | 'professional' | 'clinicar' | 'professional-locations' | 'professional-access' | 'access-requests' | 'consultation-confirmations';

export default function V1ProfessionalShell() {
  const [view, setView] = useState<ShellView>('app');
  const [recordRefresh, setRecordRefresh] = useState(0);
  const [token, setToken] = useState(readV1SessionToken());
  const [canClinicar, setCanClinicar] = useState(false);
  const [checkingClinicar, setCheckingClinicar] = useState(true);
  const [adminToken, setAdminToken] = useState('');
  const canAdmin = Boolean(token && token === adminToken);
  const api = useMemo(() => new MyDoctorV1Api(defaultV1ApiUrl(), token), [token]);

  useEffect(() => subscribeV1SessionToken(setToken), []);
  useEffect(() => {
    let current = true; setAdminToken('');
    if (token) api.getAdminSession().then(result => { if (current) setAdminToken(result.authorized ? token : ''); }).catch(() => { if (current) setAdminToken(''); });
    return () => { current = false; };
  }, [api, token]);
  useEffect(() => { if (!token) setView('app'); }, [token]);
  useEffect(() => {
    let current = true; setCanClinicar(false); setCheckingClinicar(true);
    if (token && ['professional-agenda','clinicar','professional-locations','professional-access'].includes(view)) Promise.all([api.getAccount(), api.getProfessionalProfile()]).then(([account, profile]) => { if (current) setCanClinicar(Boolean(account.isHealthProfessional && profile?.active && profile.verificationStatus === 'verified')); }).catch(() => {}).finally(() => { if (current) setCheckingClinicar(false); });
    else setCheckingClinicar(false);
    return () => { current = false; };
  }, [api, token, view]);

  const title = isAdminDestination(view) ? adminDestinations[view] : view==='professional-team'?'Minha equipe':view==='staff-workspace'?'Atendente / secretária':view==='professional-agenda'?'Agenda de atendimentos':view === 'identification-history' ? 'Acessos à minha digital' : view === 'utility' ? 'Identificar Pessoa' : view === 'professional' ? 'Meu cadastro profissional' : view === 'clinicar' ? 'Atendimento' : view === 'professional-locations' ? 'Locais que atendo' : view === 'professional-access' ? 'Solicitar acesso ao prontuário do paciente' : view === 'access-requests' ? 'Autorização de acesso' : 'Atendimentos para confirmar';

  return <>
    <RecordDictationEnhancer />
    {token&&<AlertCenter key={token} api={api}/> }
    <div className={view === 'app' ? '' : 'hidden'}><V1PreviewApp recordRefresh={recordRefresh} canAdmin={canAdmin} onNavigate={setView} /></div>
    {token&&<div className={view==='app'?'hidden':'mx-auto max-w-6xl px-4 pt-5 sm:px-6 lg:px-8'}><SessionIdentity api={api} canAdmin={canAdmin}/></div>}
    {view !== 'app' && <main className="min-h-screen bg-paper px-4 py-5 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-wide text-moss-700">MyDoctor</p><h1 className="font-display text-2xl font-bold text-ink">{title}</h1></div>
          <button type="button" onClick={() => setView('app')} className="rounded-xl border border-moss-500 px-4 py-3 text-sm font-bold text-moss-800">← Voltar ao MyDoctor</button>
        </div>
        {token && ['professional-agenda','clinicar','professional-locations','professional-access'].includes(view) && <nav aria-label="Navegação profissional" className="mb-5 flex flex-wrap gap-2">{([['clinicar','Atendimento'],['professional-agenda','Agenda de atendimentos'],['professional-access','Solicitar acesso ao prontuário do paciente'],['professional-locations','Locais que atendo']] as const).map(([key,label])=><button type="button" key={key} aria-current={view===key?'page':undefined} onClick={()=>setView(key)} className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold ${view===key?'border-moss-500 bg-moss-50 text-moss-800':'border-line text-ink'}`}><NavigationIcon destination={key} className="h-5 w-5 shrink-0"/>{label}</button>)}</nav>}
        {!token ? <section className="rounded-2xl border border-line bg-card p-5 shadow-lift"><h2 className="font-display text-xl font-bold text-ink">Faça login para continuar</h2><p className="mt-2 text-sm text-mute">Perfil profissional, Clinicar e compartilhamento usam o mesmo login do seu prontuário pessoal.</p><button type="button" onClick={() => setView('app')} className="mt-4 rounded-xl bg-pine-900 px-4 py-3 text-sm font-bold text-white">Voltar ao login</button></section>
          : view === 'professional-team' ? <ProfessionalTeam api={api}/>
          : view === 'staff-workspace' ? <StaffWorkspace key={token} api={api}/>
          : view === 'identification-history' ? <IdentificationHistoryPanel key={token} api={api}/>
          : view === 'utility' ? <PublicUtilityPanel key={token} api={api}/>
          : isAdminDestination(view) ? (canAdmin ? <div key={view}>
              {isAdminCatalog(view) ? <AdminCatalogPanel api={api} kind={adminCatalogs[view]}/>
                : view === 'admin-prescription-providers' ? <AdminPrescriptionProviders api={api}/>
                : view === 'admin-integrations' ? <AdminIntegrationsPanel api={api}/>
                : view === 'admin-verification' ? <ProfessionalAdminPanel api={api} onDecision={()=>setRecordRefresh(count=>count+1)}/>
                : view === 'admin-tutorship' ? <TutorRequestsPanel api={api} admin/>
                : view === 'admin-storage' ? <AdminStoragePlansPanel api={api}/>
                : view === 'admin-accounts' ? <AdminAccountsPanel api={api}/>
                : view === 'admin-health' ? <AdminHealthPanel api={api}/>
                : <IdentificationHistoryPanel api={api} admin/>}
            </div> : <p role="status">Acesso restrito à administração.</p>)
          : view === 'professional' ? <ProfessionalProfilePanel api={api} />
          : view === 'professional-access' ? (checkingClinicar ? <p role="status">Verificando habilitação profissional...</p> : canClinicar ? <ClinicarPanel api={api} onOpenProfessional={()=>setView('professional')}/> : <section className="rounded-xl border border-line bg-card p-5">Solicitar acesso exige perfil profissional aprovado.</section>)
          : view==='professional-agenda'?(checkingClinicar?<p role="status">Verificando habilitação profissional...</p>:canClinicar?<ProfessionalAgenda key={token} api={api}/>:<section className="rounded-xl border border-line bg-card p-5">A agenda será liberada após aprovação do perfil profissional.</section>)
          : view === 'professional-locations' ? (checkingClinicar ? <p role="status">Verificando habilitação profissional...</p> : canClinicar ? <ProfessionalLocationsPage api={api}/> : <section className="rounded-xl border border-line bg-card p-5">Locais de atendimento serão liberados após a aprovação do seu perfil profissional.</section>)
          : view === 'clinicar' ? (checkingClinicar ? <p role="status">Verificando habilitação profissional...</p> : !canClinicar ? <section className="rounded-xl border border-line bg-card p-5">Clinicar será liberado após a aprovação do seu perfil profissional.</section> : <ProfessionalConsultationWorkspace api={api} />)
          : view === 'access-requests' ? <AccessRequestsPanel api={api} />
          : <ConsultationConfirmationsPanel api={api} onDecision={() => setRecordRefresh(value => value + 1)} />}
      </div>
    </main>}
  </>;
}



