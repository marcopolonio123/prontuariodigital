import { loadProviderPolicy, openProviderSession, providerCapabilities, providerOrder, ProviderPolicyError, UnavailableBeforeSession } from './prescription-provider-policy.js';
import { Router, type Request } from 'express';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { grantedSections } from './access-scope.js';
import { createMemedClient, memedConfig, MemedError, MEMED_SCRIPT, providerId, providerRecord, sandboxPatient } from './memed-client.js';

type Session = { userId: string; eventId: string; patientId: string; doctorId: string; token: string; patientExternalId: string; expires: number };
export function memedRouter(db: any, env = process.env, request: typeof fetch = fetch) {
  const router = Router();
  const sessions = new Map<string, Session>();
  const pending = new Set<string>();
  const limits = new Map<string, number>();
  router.use((req: Request & { userId?: string }, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (!token) throw Error();
      const claims = jwt.verify(token, env.JWT_SECRET!) as { uid: string };
      if (typeof claims.uid !== 'string' || !claims.uid) throw Error();
      req.userId = claims.uid; next();
    } catch { res.status(401).json({ error: 'Entre na sua conta para continuar.' }); }
  });
  async function encounter(userId: string, eventId: string, writing: boolean, client = db) {
    const professional = await client.practitioner.findFirst({ where: { userId, active: true, verificationStatus: 'verified', user: { accountData: { path: ['isHealthProfessional'], equals: true } }, registrations: { some: { status: 'active', authority: { code: 'CRM' } } } } });
    if (!professional) throw new MemedError(403, 'A receita exige perfil médico verificado e CRM ativo.');
    const event = await client.healthEvent.findFirst({ where: { id: eventId, practitionerId: professional.id, authoredByUserId: userId, patient: { archived: false } } });
    if (!event) throw new MemedError(404, 'Atendimento não encontrado.');
    if (writing && !['draft', 'pending_patient_confirmation', 'rejected_by_patient'].includes(event.status)) throw new MemedError(409, 'Abra um atendimento editável para iniciar a prescrição.');
    const now = new Date();
    const grant = await client.accessGrant.findFirst({ where: { accountId: userId, practitionerId: professional.id, patientId: event.patientId, permission: 'read_write_consultation', revokedAt: null, validFrom: { lte: now }, OR: [{ validUntil: null }, { validUntil: { gt: now } }] } });
    if (!grant || !grantedSections(grant.scope).includes('medications')) throw new MemedError(403, 'Solicite autorização ativa do paciente para medicamentos e atendimento.');
    return event;
  }
  function cleanup() {
    const now = Date.now();
    for (const [id, session] of sessions) if (session.expires < now) sessions.delete(id);
    for (const [id, time] of limits) if (time < now - 60_000) limits.delete(id);
  }
  const guard = (fn: (req: any, res: any) => Promise<any>) => async (req: any, res: any) => {
    try { await fn(req, res); }
    catch (error) { res.status(error instanceof MemedError || error instanceof ProviderPolicyError ? error.status : 503).json({ error: error instanceof MemedError || error instanceof ProviderPolicyError ? error.message : error instanceof UnavailableBeforeSession ? 'Não foi possível abrir o provedor. Tente novamente mais tarde.' : 'Integração indisponível. Verifique a migração e tente novamente.' }); }
  };
  router.get('/status', guard(async (_req, res) => {
    try {
      const policy = await loadProviderPolicy(db);
      const capabilities = providerCapabilities(env);
      const selected = providerOrder(policy, { memed: { ready: capabilities.memed.configured, open: async():Promise<null>=>null } })[0];
      res.json({ enabled: selected.id === 'memed', selectedProvider: selected.id, policyVersion: policy.version, environment: 'sandbox', productionEnabled: false });
    } catch (error) { res.json({ enabled: false, environment: 'sandbox', productionEnabled: false, reason: error instanceof MemedError || error instanceof ProviderPolicyError ? error.message : 'Configuração de provedores indisponível. Execute a migração.' }); }
  }));
  router.get('/consultations/:id/records', guard(async (req, res) => {
    await encounter(req.userId, req.params.id, false);
    const records = await db.memedSandboxRecord.findMany({ where: { eventId: req.params.id, userId: req.userId }, orderBy: { createdAt: 'desc' }, select: { id: true, prescriptionId: true, status: true, signatureStatus: true, createdAt: true, updatedAt: true } });
    res.json(records);
  }));
  router.post('/consultations/:id/session', guard(async (req, res) => {
    const config = memedConfig(env);
    if (req.body?.acknowledgedSandbox !== true) throw new MemedError(400, 'Confirme o uso exclusivo de dados fictícios na homologação.');
    const event = await encounter(req.userId, req.params.id, true);
    const policy = await loadProviderPolicy(db);
    providerOrder(policy, { memed: { ready: true, open: async():Promise<null>=>null } });
    cleanup();
    if (pending.has(req.userId) || (limits.get(req.userId) ?? 0) > Date.now() - 10_000 || sessions.size >= 500) throw new MemedError(429, 'Aguarde alguns segundos antes de abrir outra sessão.');
    pending.add(req.userId); limits.set(req.userId, Date.now());
    try {
      const chosen = await openProviderSession(policy, { memed: { ready: true, open: async()=>{
        try { return await createMemedClient(config, request).doctor(req.userId); }
        catch (error) { if (error instanceof MemedError && error.unavailableBeforeSession) throw new UnavailableBeforeSession(); throw error; }
      } } });
      const doctor = chosen.value;
      // Recheck permissions and policy after the external I/O, before handing out a session.
      await encounter(req.userId, event.id, true);
      const currentPolicy = await loadProviderPolicy(db);
      if (currentPolicy.version !== policy.version) throw new ProviderPolicyError(409, 'A configuração de provedores mudou. Abra novamente a prescrição.');
      for (const [id, session] of sessions) if (session.userId === req.userId) sessions.delete(id);
      const sessionId = randomUUID();
      const patient = sandboxPatient(config, event.patientId);
      sessions.set(sessionId, { userId: req.userId, eventId: event.id, patientId: event.patientId, doctorId: doctor.id, token: doctor.token, patientExternalId: patient.idExterno, expires: Date.now() + 30 * 60_000 });
      res.json({ provider: chosen.provider, policyVersion: policy.version, sessionId, token: doctor.token, scriptUrl: MEMED_SCRIPT, patient, environment: 'sandbox', expiresIn: 1800 });
    } finally { pending.delete(req.userId); }
  }));
  router.delete('/consultations/:id/session/:sessionId', guard(async (req, res) => {
    const session = sessions.get(req.params.sessionId);
    if (session && session.userId === req.userId && session.eventId === req.params.id) sessions.delete(req.params.sessionId);
    res.json({ ok: true });
  }));
  router.post('/consultations/:id/events', guard(async (req, res) => {
    const config = memedConfig(env); cleanup();
    const session = sessions.get(String(req.body?.sessionId ?? ''));
    if (!session || session.userId !== req.userId || session.eventId !== req.params.id) throw new MemedError(403, 'Sessão Memed expirada. Reabra o módulo.');
    await encounter(req.userId, session.eventId, false);
    const id = providerId(req.body?.prescriptionId);
    const kind = req.body?.kind;
    if (!['emitted', 'deleted'].includes(kind)) throw new MemedError(400, 'Evento Memed inválido.');
    const body = await createMemedClient(config, request).prescription(id, session.token);
    if (sessions.get(String(req.body.sessionId)) !== session || session.expires < Date.now()) throw new MemedError(403, 'Sessão Memed expirada. Reabra o módulo.');
    // A browser event only hints that a change occurred; verify against Memed.
    if (kind === 'deleted') {
      if (body) throw new MemedError(409, 'A exclusão ainda não foi confirmada pela Memed.');
      await db.$transaction(async (tx: any) => {
        await encounter(req.userId, session.eventId, false, tx);
        await tx.memedSandboxRecord.updateMany({ where: { userId: req.userId, prescriptionId: id }, data: { status: 'deleted' } });
      });
      return res.json({ ok: true, status: 'deleted' });
    }
    const verified = providerRecord(body, id, session.doctorId, session.patientExternalId);
    // Lock the encounter row shared with edits, recheck grant/ownership, then insert idempotently.
    await db.$transaction(async (tx: any) => {
      await tx.$queryRawUnsafe('SELECT id FROM "HealthEvent" WHERE id=$1 FOR UPDATE', session.eventId);
      await encounter(req.userId, session.eventId, false, tx);
      const current = await tx.memedSandboxRecord.findUnique({ where: { userId_prescriptionId: { userId: req.userId, prescriptionId: id } } });
      if (current && (current.eventId !== session.eventId || current.patientId !== session.patientId || current.status === 'deleted')) throw new MemedError(409, 'Receita já vinculada a outro contexto ou excluída.');
      await tx.memedSandboxRecord.upsert({ where: { userId_prescriptionId: { userId: req.userId, prescriptionId: id } }, create: { id: randomUUID(), userId: req.userId, eventId: session.eventId, patientId: session.patientId, prescriptionId: id, status: 'provider_reported', signatureStatus: verified.signatureStatus }, update: {} });
    });
    res.json({ ok: true, status: 'provider_reported', signatureStatus: 'unverified' });
  }));
  return router;
}
