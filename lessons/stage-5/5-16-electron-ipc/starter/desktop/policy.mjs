/** @param {string} policyFile */
export function createPolicyReader(policyFile) {
  return async (/** @type {unknown} */ _documentId) => {
    void policyFile;
    void _documentId;
    return await Promise.resolve({ ok: false, code: 'NOT_READY' });
  };
}
