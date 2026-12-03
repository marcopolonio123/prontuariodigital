import { createHmac } from 'node:crypto';

export class MemedError extends Error {
  constructor(public status: number, message: string, public unavailableBeforeSession = false) { super(message); }
}
export const MEMED_SCRIPT = 'https://integrations.memed.com.br/modulos/plataforma.sinapse-prescricao/build/sinapse-prescricao.min.js';
const API = 'https://integrations.api.memed.com.br/v1';
export function memedConfig(env = process.env) {
  if (env.MEMED_ENABLED !== 'true') throw new MemedError(503, 'Integração Memed não habilitada neste ambiente.');
  // Production is deliberately unsupported until contractual/technical validation is complete.
  if (env.MEMED_ENV !== 'sandbox' || env.MYDOCTOR_ENV !== 'homologacao') throw new MemedError(503, 'A integração está disponível apenas na homologação.');
  if (!env.MEMED_API_KEY || !env.MEMED_SECRET_KEY || !/^[a-z0-9-]{8,60}$/.test(env.MEMED_PARTNER_PREFIX ?? '') || (env.JWT_SECRET?.length ?? 0) < 32) throw new MemedError(503, 'Configuração Memed incompleta.');
  let fixture: any;
  try { fixture = JSON.parse(env.MEMED_SANDBOX_PRESCRIBER_JSON ?? ''); } catch { throw new MemedError(503, 'Configure o prescritor fictício da homologação.'); }
  if (!fixture || !/^\d{11}$/.test(fixture.cpf ?? '') || !/^\d{1,12}$/.test(fixture.registration ?? '') || !/^[A-Z]{2}$/.test(fixture.region ?? '') || !/^\d{2}\/\d{2}\/\d{4}$/.test(fixture.birthDate ?? '')) throw new MemedError(503, 'Dados do prescritor fictício incompletos.');
  return { key: env.MEMED_API_KEY, secret: env.MEMED_SECRET_KEY, prefix: env.MEMED_PARTNER_PREFIX!, salt: env.JWT_SECRET!, fixture };
}
export function externalId(config: ReturnType<typeof memedConfig>, kind: string, id: string) {
  return `${config.prefix}-${kind}-${createHmac('sha256', config.salt).update(id).digest('hex').slice(0,32)}`;
}
export function sandboxDoctor(config: ReturnType<typeof memedConfig>, id: string) {
  return { data: { type: 'usuarios', attributes: { external_id: externalId(config, 'doctor', id), nome: 'Medico', sobrenome: 'Ficticio MyDoctor', cpf: config.fixture.cpf, data_nascimento: config.fixture.birthDate, board: { board_code: 'CRM', board_number: config.fixture.registration, board_state: config.fixture.region } } } };
}
export function sandboxPatient(config: ReturnType<typeof memedConfig>, id: string) {
  // Never copy real account/contact/clinical data to the shared Memed sandbox.
  return { idExterno: externalId(config, 'patient', id), nome: 'Paciente Ficticio MyDoctor', sexo: 'Feminino', cpf: '39053344705', data_nascimento: '15/05/1985' };
}
export function providerId(value: unknown): string {
  const id = String(value ?? '');
  if (!/^\d{1,20}$/.test(id)) throw new MemedError(400, 'Identificador de prescrição inválido.');
  return id;
}
export function providerRecord(body: any, expectedId: string, doctorId: string, patientExternalId: string) {
  const data = body?.data;
  const attrs = data?.attributes ?? data;
  if (!attrs || String(data.id ?? attrs.id) !== expectedId || String(attrs.medicos_id ?? attrs.medicos?.id) !== doctorId || String(attrs.paciente?.external_id ?? '') !== patientExternalId) throw new MemedError(409, 'A Memed não confirmou o vínculo entre receita, prescritor e paciente fictício.');
  // Provider-reported signed flags are not cryptographic or sanitary validation.
  return { prescriptionId: expectedId, signatureStatus: 'unverified' as const };
}
export function createMemedClient(config: ReturnType<typeof memedConfig>, request: typeof fetch = fetch) {
  async function call(path: string, options: RequestInit = {}, token?: string) {
    const url = new URL(API + path);
    if (!token) { url.searchParams.set('api-key', config.key); url.searchParams.set('secret-key', config.secret); }
    let response: globalThis.Response;
    try { response = await request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000), headers: { Accept: 'application/vnd.api+json', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } }); }
    catch { throw new MemedError(502, 'Não foi possível conectar à Memed. Tente novamente mais tarde.', true); }
    if (response.status === 404) return null;
    if (!response.ok) throw new MemedError(502, 'A Memed não concluiu a solicitação. Confira a configuração e os dados de teste.', response.status >= 500);
    // Limit untrusted responses and never surface upstream messages/URLs containing keys.
    const text = await response.text();
    if (text.length > 2_000_000) throw new MemedError(502, 'Resposta da Memed excedeu o limite.');
    try { return JSON.parse(text); } catch { throw new MemedError(502, 'Resposta inesperada da Memed.'); }
  }
  return {
    async doctor(id: string) {
      const external = externalId(config, 'doctor', id);
      let body = await call('/sinapse-prescricao/usuarios/' + encodeURIComponent(external));
      if (!body) body = await call('/sinapse-prescricao/usuarios', { method: 'POST', body: JSON.stringify(sandboxDoctor(config, id)) });
      const user = body?.data;
      if (!user?.id || !user.attributes?.token || user.attributes.external_id !== external || user.attributes.cpf !== config.fixture.cpf) throw new MemedError(409, 'A Memed não confirmou o prescritor fictício configurado.');
      return { id: String(user.id), token: String(user.attributes.token) };
    },
    prescription(id: string, token: string) { return call('/prescricoes/' + providerId(id) + '?structuredDocuments=true', {}, token); },
  };
}
