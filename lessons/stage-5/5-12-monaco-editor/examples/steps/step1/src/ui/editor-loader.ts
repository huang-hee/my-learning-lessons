type EditorModule = typeof import('./editor/session.ts');

// #region loader
export function loadEditor(): Promise<EditorModule> {
  // 第二步：第一次调用才下载 ./editor/session.ts，之后用同一份，失败的不留着
  return Promise.reject(new Error('还没有写下载编辑器的代码'));
}

/** 用户多半要打开编辑器时提前下载。失败先不提示，真正打开时会再试 */
export function preloadEditor(): void {
  loadEditor().catch(() => {});
}
// #endregion loader
