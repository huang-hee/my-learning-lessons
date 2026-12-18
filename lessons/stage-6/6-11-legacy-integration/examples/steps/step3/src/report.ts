import { DatabaseSync } from 'node:sqlite';

export type PolicyEvidence = {
  library: 'travel';
  documentId: 'expense-policy';
  version: number;
  nightlyLimitMinor: number;
  currency: 'CNY';
  updatedAt: string;
};

// #region open-report
export function openReport(path: string): DatabaseSync {
  return new DatabaseSync(path, { readOnly: true });
}
// #endregion open-report

// #region lookup-report
export function findPolicy(db: DatabaseSync, version: number): PolicyEvidence | undefined {
  const row = db
    .prepare(
      `SELECT doc_ver, nightly_fen, ccy, updated_epoch_s
       FROM policy_archive
       WHERE lib_code = 'travel' AND doc_code = 'expense-policy' AND doc_ver = ?`,
    )
    .get(version);
  if (!row) return undefined;

  const { doc_ver, nightly_fen, ccy, updated_epoch_s } = row;
  if (
    typeof doc_ver !== 'number' ||
    typeof nightly_fen !== 'number' ||
    !Number.isSafeInteger(nightly_fen) ||
    nightly_fen < 0 ||
    ccy !== 'CNY' ||
    typeof updated_epoch_s !== 'number' ||
    !Number.isSafeInteger(updated_epoch_s)
  ) {
    throw new Error('旧库记录不符合字段契约');
  }

  return {
    library: 'travel',
    documentId: 'expense-policy',
    version: doc_ver,
    nightlyLimitMinor: nightly_fen,
    currency: ccy,
    updatedAt: new Date(updated_epoch_s * 1000).toISOString(),
  };
}
// #endregion lookup-report
