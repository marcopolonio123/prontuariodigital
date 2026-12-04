import { lookupCnes, CnesError } from './cnes-directory.js';
import type { PrismaClient } from '@prisma/client';

/** Only official organization references are refreshed. Clinical/location snapshots and schedules remain intact. */
export async function refreshCnesReferences(db: PrismaClient, transport: typeof fetch = fetch) {
  let cursor: string | undefined;
  let checked = 0, updated = 0, failed = 0, consecutiveFailures = 0;
  for (;;) {
    const rows = await db.organizationIdentifier.findMany({ where: { system: 'CNES', source: 'DEMAS_CNES' }, select: { id: true, value: true, organizationId: true }, orderBy: { id: 'asc' }, take: 100, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
    if (!rows.length) break;
    for (const row of rows) {
      checked++;
      try {
        const official = await lookupCnes(row.value, transport);
        await db.$transaction(async tx => {
          // A concurrent manual relink must not be overwritten by a stale response.
          const linked = await tx.organizationIdentifier.updateMany({ where: { id: row.id, system: 'CNES', value: row.value, source: 'DEMAS_CNES', organizationId: row.organizationId }, data: { verifiedAt: new Date() } });
          if (linked.count) {
            await tx.organization.update({ where: { id: row.organizationId }, data: { name: official.name, legalName: official.legalName } });
          }
        });
        updated++; consecutiveFailures = 0;
      } catch (error) {
        failed++; consecutiveFailures++;
        if (error instanceof CnesError && [404, 422].includes(error.status)) {
          await db.organizationIdentifier.updateMany({ where: { id: row.id, value: row.value }, data: { verifiedAt: null } });
        }
        if (consecutiveFailures >= 5) throw new Error(`CNES refresh interrupted after repeated failures (${checked} checked; ${failed} failed).`);
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    cursor = rows[rows.length - 1].id;
  }
  if (failed) throw new Error(`CNES refresh incomplete (${checked} checked; ${updated} refreshed; ${failed} failed).`);
  return { checked, updated };
}
