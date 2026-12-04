import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

// Releases are immutable; an atomic symlink switch publishes both catalogs together.
export function referenceDataFile(name: string) {
  const directory = process.env.MYDOCTOR_REFERENCE_DIR;
  if (directory) {
    if (!isAbsolute(directory)) throw new Error('MYDOCTOR_REFERENCE_DIR must be absolute');
    if (existsSync(directory)) return join(realpathSync(directory), name);
  }
  return join(__dirname, '../data', name);
}
