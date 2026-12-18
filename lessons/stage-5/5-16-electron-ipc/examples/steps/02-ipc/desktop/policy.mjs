import { readFile } from 'node:fs/promises';

/** @param {string} policyFile */
export function createPolicyReader(policyFile) {
  // #region read-policy
  return async (/** @type {unknown} */ documentId) => {
    if (documentId !== 'expense-policy') {
      return { ok: false, code: 'UNKNOWN_DOCUMENT' };
    }

    try {
      const text = await readFile(policyFile, 'utf8');
      return {
        ok: true,
        document: { id: 'expense-policy', kbId: 'travel', version: 2, text },
      };
    } catch {
      return { ok: false, code: 'READ_FAILED' };
    }
  };
  // #endregion read-policy
}
