export const CONTENT_SECURITY_POLICY = `
  default-src 'none';
  script-src app:;
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:;
  font-src 'self' data:;
  connect-src https://agent.example.com wss://agent.example.com;
  frame-ancestors 'none';
  base-uri 'none';
  form-action 'none'
`.replace(/\s+/g, ' ');

/**
 * @param {{
 *   BrowserWindow: typeof import('electron').BrowserWindow,
 *   openExternal: (url: string) => Promise<void>,
 *   preload: string,
 *   externalHosts: readonly string[],
 * }} deps
 */
export function createWorkbenchWindow({ BrowserWindow, openExternal, preload, externalHosts }) {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      preload,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
      devTools: false,
    },
  });
  window.once('ready-to-show', () => window.show());
  window.setMenuBarVisibility(false);

  const contents = window.webContents;
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (URL.canParse(url)) {
      const { protocol, host, username, password } = new URL(url);
      const plain = username === '' && password === '';
      if (protocol === 'https:' && plain && externalHosts.includes(host)) void openExternal(url);
    }
    return { action: 'deny' };
  });

  const { session } = contents;
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
  session.setDisplayMediaRequestHandler((_request, callback) => callback(null));
  void session.setProxy({ mode: 'direct' }).catch(console.error);
  return window;
}
