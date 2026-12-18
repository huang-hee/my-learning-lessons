/**
 * @param {Pick<import('electron').IpcMain, 'handle'>} ipcMain
 * @param {import('electron').WebContents} owner
 * @param {string} pageUrl
 * @param {(documentId: unknown) => Promise<unknown>} readPolicy
 */
export function registerPolicyRead(ipcMain, owner, pageUrl, readPolicy) {
  // #region register
  ipcMain.handle('policy:read', (event, documentId) => {
    const frame = event.senderFrame;
    if (event.sender !== owner || !frame || frame !== owner.mainFrame || frame.url !== pageUrl) {
      return { ok: false, code: 'FORBIDDEN' };
    }

    return readPolicy(documentId);
  });
  // #endregion register
}
