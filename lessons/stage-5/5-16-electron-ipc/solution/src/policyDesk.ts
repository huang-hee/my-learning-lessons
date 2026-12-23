import { settle, type Failure, type Platform, type Result } from './platform.ts';

export type PolicyDocument = { id: string; kbId: string; version: number; text: string };
export type PolicyResult = { ok: true; document: PolicyDocument } | Failure;

// #region catalog
/** 业务知识都在这里：哪份制度、哪个版本、放在资料文件夹的什么位置 */
const CATALOG = new Map([
  ['expense-policy', { kbId: 'travel', version: 2, path: 'policies/expense-policy-v2.md' }],
]);
// #endregion catalog

// #region desk
export function createPolicyDesk(platform: Platform, folderId: string) {
  return {
    async readPolicy(documentId: string): Promise<PolicyResult> {
      const entry = CATALOG.get(documentId);
      if (!entry) return { ok: false, code: 'UNKNOWN_DOCUMENT' };

      const result = await settle(platform.readText(folderId, entry.path));
      if (!result.ok) return result;
      const { kbId, version } = entry;
      return { ok: true, document: { id: documentId, kbId, version, text: result.text } };
    },
    saveNote(documentId: string, text: string): Promise<Result> {
      return settle(platform.writeText(folderId, `notes/${documentId}.md`, text));
    },
  };
}
// #endregion desk
