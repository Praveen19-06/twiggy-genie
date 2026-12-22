import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { pool } from './pool.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function migrate() {
  // schema.sql sits next to this file in src/ and is copied next to the compiled file in dist/.
  const candidates = [path.join(here, 'schema.sql'), path.join(here, '../../../src/db/schema.sql')];
  const file = candidates.find((p) => { try { readFileSync(p); return true; } catch { return false; } });
  if (!file) throw new Error('schema.sql not found');
  await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  await pool.query(readFileSync(file, 'utf8'));
}

// Run directly (npm run db:migrate or node dist/src/db/migrate.js). pathToFileURL keeps this working on Windows too.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  migrate().then(() => { console.log('migrated'); return pool.end(); });
}
