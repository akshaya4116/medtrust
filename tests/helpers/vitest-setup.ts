import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll } from 'vitest';

// Hard architectural guard: runs before any test module is imported so
// server/db.ts can NEVER resolve to workspace medtrust.db during test runs.
const fallbackTmpDb = path.join(
  os.tmpdir(),
  `medtrust-vitest-guard-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.db`
);

if (!process.env.MEDTRUST_DB_PATH) {
  process.env.MEDTRUST_DB_PATH = fallbackTmpDb;
}

afterAll(() => {
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${fallbackTmpDb}${suffix}`;
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
      } catch {
        // ignore cleanup race
      }
    }
  }
});
