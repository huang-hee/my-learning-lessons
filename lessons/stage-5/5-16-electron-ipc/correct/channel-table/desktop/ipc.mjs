/**
 * @param {Pick<import('electron').IpcMain, 'handle'>} ipcMain
 * @param {{
 *   owner: import('electron').WebContents,
 *   pageOrigin: string,
 *   chooseFolder: () => Promise<string | undefined>,
 *   policy: any,
 *   files: any,
 * }} deps
 */
export function registerPlatform(ipcMain, { owner, pageOrigin, chooseFolder, policy, files }) {
  /** @param {import('electron').IpcMainInvokeEvent} event */
  const isPage = ({ sender, senderFrame }) => {
    if (senderFrame === null || sender.id !== owner.id || senderFrame.parent !== null) return false;
    const { protocol, host } = new URL(senderFrame.url);
    return `${protocol}//${host}` === pageOrigin;
  };
  /** @param {unknown} value */
  const text = (value) => typeof value === 'string';

  const table = {
    'platform:pick-folder': {
      accepts: [],
      run: async () => {
        const directory = await chooseFolder();
        if (!directory) return { ok: false, code: 'CANCELED' };
        return { ok: true, folder: await policy.grant(directory) };
      },
    },
    'platform:forget-folder': {
      accepts: [text],
      run: (/** @type {string} */ id) => {
        policy.revoke(id);
        return Promise.resolve({ ok: true });
      },
    },
    'platform:read-text': {
      accepts: [text, text],
      run: async (/** @type {string} */ id, /** @type {string} */ path) => {
        return { ok: true, text: await files.readText(id, path) };
      },
    },
    'platform:write-text': {
      accepts: [text, text, text],
      run: async (
        /** @type {string} */ id,
        /** @type {string} */ path,
        /** @type {string} */ value,
      ) => {
        await files.writeText(id, path, value);
        return { ok: true };
      },
    },
  };

  for (const [channel, { accepts, run }] of Object.entries(table)) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isPage(event)) return { ok: false, code: 'FORBIDDEN' };
      const matches = args.length === accepts.length && accepts.every((ok, i) => ok(args[i]));
      if (!matches) return { ok: false, code: 'BAD_REQUEST' };
      return /** @type {any} */ (run)(...args).catch((/** @type {any} */ error) => {
        const known = { ENOENT: 'NOT_FOUND' };
        const own = error.constructor.name === 'PlatformError' ? error.code : undefined;
        return { ok: false, code: own ?? Reflect.get(known, error.code) ?? 'IO_FAILED' };
      });
    });
  }
}
