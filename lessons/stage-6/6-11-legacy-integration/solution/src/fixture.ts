import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// #region fixture
function seedReport(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE policy_archive (
      lib_code TEXT NOT NULL,
      doc_code TEXT NOT NULL,
      doc_ver INTEGER NOT NULL,
      nightly_fen INTEGER NOT NULL,
      ccy TEXT NOT NULL,
      updated_epoch_s INTEGER NOT NULL,
      internal_note TEXT NOT NULL,
      PRIMARY KEY (lib_code, doc_code, doc_ver)
    ) STRICT;
    INSERT INTO policy_archive VALUES
      ('travel', 'expense-policy', 1, 50000, 'CNY', 1735689600, '旧版归档'),
      ('travel', 'expense-policy', 2, 65000, 'CNY', 1751328000, '差旅内部备注'),
      ('finance', 'expense-policy', 2, 88000, 'CNY', 1751328000, '财务内部备注'),
      ('travel', 'other-policy', 3, 99900, 'CNY', 1751328000, '另一制度');
  `);
}
// #endregion fixture

export async function withReportFixture<T>(
  run: (path: string) => T | Promise<T>,
  configure?: (db: DatabaseSync) => void,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'mll-6.11-'));
  try {
    const path = join(dir, 'report.sqlite');
    const writer = new DatabaseSync(path);
    try {
      seedReport(writer);
      configure?.(writer);
    } finally {
      writer.close();
    }
    return await run(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
