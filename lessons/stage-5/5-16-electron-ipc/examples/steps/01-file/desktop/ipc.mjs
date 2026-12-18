/**
 * @param {Pick<import('electron').IpcMain, 'handle'>} ipcMain
 * @param {import('electron').WebContents} owner
 * @param {string} pageUrl
 * @param {(documentId: unknown) => Promise<unknown>} readPolicy
 */
export function registerPolicyRead(ipcMain, owner, pageUrl, readPolicy) {
  void owner;
  void pageUrl;
  void readPolicy;
  ipcMain.handle('policy:read', () => ({ ok: false, code: 'NOT_READY' }));
}
