import { memedConfig } from './memed-client.js';

export const providerNames = { memed: 'Memed', prescreve: 'Prescreve', prescri: 'Prescri' } as const;
export type PrescriptionProviderId = keyof typeof providerNames;
export interface ProviderChoice { id: PrescriptionProviderId; enabled: boolean; priority: number }
export interface ProviderPolicy { version: number; enabled: boolean; automaticFailover: boolean; providers: ProviderChoice[] }
export class ProviderPolicyError extends Error { constructor(public status: number, message: string) { super(message); } }
export class UnavailableBeforeSession extends Error {}
export function parseProviderPolicy(body: any): ProviderPolicy {
  if (!body || typeof body.enabled !== 'boolean' || typeof body.automaticFailover !== 'boolean' || !Number.isSafeInteger(body.version) || body.version < 1 || !Array.isArray(body.providers) || body.providers.length !== 3) throw new ProviderPolicyError(400, 'Confira os controles e a versão da configuração.');
  const providers: ProviderChoice[] = body.providers.map((item: any) => {
    if (!item || typeof item.id !== 'string' || !Object.hasOwn(providerNames, item.id) || typeof item.enabled !== 'boolean' || ![1,2,3].includes(item.priority)) throw new ProviderPolicyError(400, 'Provedor, prioridade ou situação inválida.');
    return { id: item.id, enabled: item.enabled, priority: item.priority };
  });
  if (new Set(providers.map(item=>item.id)).size !== 3 || new Set(providers.map(item=>item.priority)).size !== 3) throw new ProviderPolicyError(400, 'Cada provedor e cada prioridade devem aparecer uma única vez.');
  return { version: body.version, enabled: body.enabled, automaticFailover: body.automaticFailover, providers: providers.sort((a,b)=>a.priority-b.priority) };
}
export async function loadProviderPolicy(db: any): Promise<ProviderPolicy> {
  const row = await db.prescriptionProviderConfig.findUnique({ where: { id: 'prescriptions' } });
  if (!row) throw new ProviderPolicyError(503, 'Configuração de provedores ausente. Execute a migração e configure pela administração.');
  return parseProviderPolicy(row);
}
export function providerCapabilities(env = process.env) {
  let reason = '';
  try { memedConfig(env); } catch (error) { reason = error instanceof Error ? error.message : 'Configuração Memed incompleta.'; }
  return {
    memed: { implemented: true, configured: !reason, environment: 'sandbox', reason: reason || 'Configurado para homologação. Disponibilidade externa ainda não consultada.' },
    prescreve: { implemented: false, configured: false, environment: 'not_integrated', reason: 'Conector Prescreve ainda não implementado.' },
    prescri: { implemented: false, configured: false, environment: 'not_integrated', reason: 'Conector Prescri ainda não implementado.' },
  };
}
export interface ProviderAdapter<T> { ready: boolean; open: () => Promise<T> }
export function providerOrder<T>(policy: ProviderPolicy, adapters: Partial<Record<PrescriptionProviderId, ProviderAdapter<T>>>) {
  if (!policy.enabled) throw new ProviderPolicyError(503, 'Prescrição por provedores desligada pelo administrador.');
  const choices = policy.providers.filter(item=>item.enabled).sort((a,b)=>a.priority-b.priority);
  if (!choices.length) throw new ProviderPolicyError(503, 'Nenhum provedor de receitas está ligado.');
  const candidates = policy.automaticFailover ? choices : choices.slice(0,1);
  const eligible = candidates.filter(item=>adapters[item.id]?.ready);
  if (!eligible.length) throw new ProviderPolicyError(503, policy.automaticFailover ? 'Nenhum provedor ligado está integrado e configurado.' : 'O provedor prioritário está sem integração ou configuração. Revise as configurações.');
  return eligible;
}
/** Called only before opening a new prescription. Never route signature, sync, retry or dispensing here. */
export async function openProviderSession<T>(policy: ProviderPolicy, adapters: Partial<Record<PrescriptionProviderId, ProviderAdapter<T>>>) {
  const candidates = providerOrder(policy, adapters);
  for (const [index, choice] of candidates.entries()) {
    try { return { provider: choice.id, value: await adapters[choice.id]!.open() }; }
    catch (error) {
      if (!(error instanceof UnavailableBeforeSession) || !policy.automaticFailover || index === candidates.length-1) throw error;
    }
  }
  throw new ProviderPolicyError(503, 'Nenhum provedor de receitas disponível.');
}
export function providerSettingsView(row: any, env = process.env) {
  const policy = parseProviderPolicy(row);
  const capabilities = providerCapabilities(env);
  let selected: PrescriptionProviderId | null = null;
  try { selected = providerOrder(policy, Object.fromEntries(Object.entries(capabilities).map(([id,value])=>[id,{ready:value.configured,open:async():Promise<null>=>null}])))[0].id; } catch {}
  return { ...policy, updatedAt: row.updatedAt, updatedBy: row.updatedBy, selectedProvider: selected, productionEnabled: false,
    capabilities: policy.providers.map(item=>({id:item.id,name:providerNames[item.id],...capabilities[item.id]})) };
}
