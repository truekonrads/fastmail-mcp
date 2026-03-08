import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface TempDb {
  dbPath: string;
  cleanup(): void;
}

export function createTempDb(): TempDb {
  const dir = mkdtempSync(join(tmpdir(), 'fmcp-test-'));
  const dbPath = join(dir, 'test.db');
  return {
    dbPath,
    cleanup() {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best effort
      }
    },
  };
}
