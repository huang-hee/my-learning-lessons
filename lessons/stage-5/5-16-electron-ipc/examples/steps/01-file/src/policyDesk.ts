export type PolicyDocument = { id: string; kbId: string; version: number; text: string };

export type PolicyResult = { ok: true; document: PolicyDocument } | { ok: false; code: string };

declare global {
  interface Window {
    policyDesk?: { readPolicy: (documentId: string) => Promise<PolicyResult> };
  }
}

export function readLocalPolicy(_documentId: string): Promise<PolicyResult> {
  void _documentId;
  return Promise.resolve({ ok: false, code: 'BRIDGE_MISSING' });
}
