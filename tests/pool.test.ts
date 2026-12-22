import { describe, it, expect } from 'vitest';
import { pool, q } from '../src/db/pool.js';

describe('postgres pool', () => {
  it('survives a dropped idle connection instead of crashing the process', async () => {
    expect(pool.listenerCount('error')).toBeGreaterThan(0);
    const c = await pool.connect();
    c.release();
    // Simulate the server (e.g. Neon) killing an idle connection.
    const err = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    expect(() => pool.emit('error', err, c)).not.toThrow();
    expect((await q<{ ok: number }>('SELECT 1 AS ok'))[0].ok).toBe(1);
  });
});
