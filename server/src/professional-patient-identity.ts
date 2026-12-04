type PatientIdentitySource = {
  status: string;
  grant: { revokedAt: Date | null; validUntil: Date | null } | null;
  patient: { recordNumber: number; data: unknown; owner: { accountData: unknown } };
};
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

export function authorizedPatientIdentity(row: PatientIdentitySource, now = Date.now()) {
  if (row.status !== 'approved' || !row.grant || row.grant.revokedAt || (row.grant.validUntil && row.grant.validUntil.getTime() <= now)) return {};
  const data = object(row.patient.data);
  const owner = data.relationshipToOwner === 'self' ? object(row.patient.owner.accountData) : {};
  return {
    patientRecord: String(row.patient.recordNumber),
    patientBirthDate: text(data.birthDate) || text(owner.birthDate) || null,
    patientMotherName: text(data.motherName) || text(owner.motherName) || null,
  };
}
