import type { Monaco, Surface } from './editorModel.ts';

// #region diff-model
export function mountDiff(
  monaco: Monaco,
  host: HTMLElement,
  saved: string,
  draft: string,
): Surface {
  const { editor } = monaco;
  const view = editor.createDiffEditor(host, {
    readOnly: true,
    originalEditable: false,
    originalAriaLabel: '已保存 JSON',
    modifiedAriaLabel: '草稿 JSON 对比',
    automaticLayout: true,
    renderSideBySide: true,
    useInlineViewWhenSpaceIsLimited: true,
    renderSideBySideInlineBreakpoint: 620,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
  });
  const original = editor.createModel(saved, 'json');
  const modified = editor.createModel(draft, 'json');
  view.setModel({ original, modified });
  return {
    replaceDraft(next) {
      if (modified.getValue() !== next) modified.setValue(next);
    },
    dispose() {
      view.dispose();
      original.dispose();
      modified.dispose();
    },
  };
}
// #endregion diff-model
