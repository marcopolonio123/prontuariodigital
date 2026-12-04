import { spawn } from 'node:child_process';
import { writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { prisma } from '../dist/db.js';
import { refreshCnesReferences } from '../dist/reference-refresh.js';
const storage = process.env.REFERENCE_STORAGE_DIR;
if (!storage || !path.isAbsolute(storage)) throw new Error('REFERENCE_STORAGE_DIR must be absolute');
const status = { startedAt: new Date().toISOString(), medications: 'pending', cnes: 'pending', result: 'running' };
let failed = false;
try {
  try {
    await new Promise((resolve, reject) => {
      const child = spawn('/usr/bin/python3', [fileURLToPath(new URL('./refresh-reference-catalogs.py', import.meta.url)), '--storage', storage], { stdio: 'inherit' });
      child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(new Error('Medication reference refresh failed')));
    });
    status.medications = 'success';
  } catch { status.medications = 'failed'; failed = true; }
  try { status.cnesDetails = await refreshCnesReferences(prisma); status.cnes = 'success'; }
  catch { status.cnes = 'failed'; failed = true; }
} finally {
  status.finishedAt = new Date().toISOString(); status.result = failed ? 'failed' : 'success';
  const target = path.join(storage, 'last-run.json');
  await writeFile(target+'.next', JSON.stringify(status)); await rename(target+'.next', target);
  console.log(JSON.stringify(status));
  await prisma.$disconnect();
}
if (failed) process.exitCode = 1;
