export type PolicyDocument = { id: string; kbId: string; version: number; text: string };

export type PolicyResult = { ok: true; document: PolicyDocument } | { ok: false; code: string };

declare global {
  interface Window {
    policyDesk?: { readPolicy: (documentId: string) => Promise<PolicyResult> };
  }
}

// #region client
export async function readLocalPolicy(documentId: string): Promise<PolicyResult> {
  try {
    const desk = window.policyDesk;
    if (!desk) return { ok: false, code: 'BRIDGE_MISSING' };
    return await desk.readPolicy(documentId);
  } catch {
    return { ok: false, code: 'IPC_FAILED' };
  }
}
// #endregion client
