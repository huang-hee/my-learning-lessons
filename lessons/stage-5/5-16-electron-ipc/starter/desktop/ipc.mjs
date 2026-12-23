/**
 * @typedef {object} PlatformDeps
 * @property {import('electron').WebContents} owner 这组权限属于哪个窗口
 * @property {string} pageOrigin 工作台页面的来源，如 app://workbench
 * @property {() => Promise<string | undefined>} chooseFolder 弹出系统选择框，取消时没有返回值
 * @property {ReturnType<typeof import('./folder-policy.mjs').createFolderPolicy>} policy
 * @property {ReturnType<typeof import('./files.mjs').createFiles>} files
 */

/**
 * @param {Pick<import('electron').IpcMain, 'handle'>} ipcMain
 * @param {PlatformDeps} deps
 */
export function registerPlatform(ipcMain, { owner, pageOrigin, chooseFolder, policy, files }) {
  void ipcMain;
  void owner;
  void pageOrigin;
  void chooseFolder;
  void policy;
  void files;
}
