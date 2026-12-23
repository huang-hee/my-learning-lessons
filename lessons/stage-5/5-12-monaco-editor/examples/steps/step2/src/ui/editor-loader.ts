type EditorModule = typeof import('./editor/session.ts');

// #region loader
let loading: Promise<EditorModule> | null = null;

/** 第一次调用才下载 Monaco，之后都用同一份；下载失败的不留着，下一次重新请求 */
export function loadEditor(): Promise<EditorModule> {
  loading ??= import('./editor/session.ts').catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** 用户多半要打开编辑器时提前下载。失败先不提示，真正打开时会再试 */
export function preloadEditor(): void {
  loadEditor().catch(() => {});
}
// #endregion loader
