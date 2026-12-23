const directives = {
  'default-src': ["'self'"],
  'object-src': ["'none'"],
  'frame-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
  'connect-src': ["'self'", 'https://agent.example.com'],
};

export const CONTENT_SECURITY_POLICY = Object.entries(directives)
  .map(([name, sources]) => `${name} ${sources.join(' ')};`)
  .join(' ');

/**
 * @param {{
 *   BrowserWindow: typeof import('electron').BrowserWindow,
 *   openExternal: (url: string) => Promise<void>,
 *   preload: string,
 *   externalHosts: readonly string[],
 * }} deps
 */
export function createWorkbenchWindow(deps) {
  // 三个安全选项的默认值就是要的值，不写
  const window = new deps.BrowserWindow({ webPreferences: { preload: deps.preload } });
  const { webContents } = window;

  webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('app://workbench/')) event.preventDefault();
  });
  webContents.setWindowOpenHandler((details) => {
    let link;
    try {
      link = new URL(details.url);
    } catch {
      return { action: 'deny' };
    }
    if (deps.externalHosts.some((host) => link.origin === `https://${host}`) && !link.username) {
      deps.openExternal(link.href).catch(console.error);
    }
    return { action: 'deny' };
  });

  const allowed = new Set(['clipboard-sanitized-write']);
  webContents.session.setPermissionRequestHandler((_contents, name, done) => {
    done(allowed.has(name));
  });
  webContents.session.setPermissionCheckHandler((_contents, name) => allowed.has(name));
  return window;
}
