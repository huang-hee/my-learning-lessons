import { PlatformError } from './platform-error.mjs';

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
  // #region handle
  /**
   * 每个频道都从这里登记：先认发送方，再查参数，出了错只交出错误码
   * @param {string} channel
   * @param {number} argumentCount
   * @param {(...args: string[]) => Promise<object | void>} run
   */
  function handle(channel, argumentCount, run) {
    ipcMain.handle(channel, async (event, ...args) => {
      const frame = event.senderFrame;
      const trusted =
        event.sender === owner && frame === owner.mainFrame && frame.origin === pageOrigin;
      if (!trusted) return { ok: false, code: 'FORBIDDEN' };

      if (args.length !== argumentCount || args.some((arg) => typeof arg !== 'string')) {
        return { ok: false, code: 'BAD_REQUEST' };
      }

      try {
        return { ok: true, ...(await run(...args)) };
      } catch (error) {
        return { ok: false, code: codeOf(channel, error) };
      }
    });
  }
  // #endregion handle

  // #region channels
  handle('platform:pick-folder', 0, async () => {
    const directory = await chooseFolder();
    if (directory === undefined) throw new PlatformError('CANCELED');
    return { folder: await policy.grant(directory) };
  });
  handle('platform:forget-folder', 1, async (folderId) => {
    policy.revoke(folderId);
  });
  handle('platform:read-text', 2, async (folderId, path) => {
    return { text: await files.readText(folderId, path) };
  });
  handle('platform:write-text', 3, async (folderId, path, text) => {
    await files.writeText(folderId, path, text);
  });
  // #endregion channels
}

// #region code-of
/**
 * @param {string} channel
 * @param {unknown} error
 */
function codeOf(channel, error) {
  if (error instanceof PlatformError) return error.code;
  if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return 'NOT_FOUND';
  // 系统消息里有完整路径，写进主进程的日志就够了
  console.error(channel, error);
  return 'IO_FAILED';
}
// #endregion code-of
