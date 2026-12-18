import type { Monaco, Surface } from './editorModel.ts';

export const mountDiff: (
  monaco: Monaco,
  host: HTMLElement,
  saved: string,
  draft: string,
) => Surface = () => {
  // 第三步，创建只读差异视图。
  return { replaceDraft() {}, dispose() {} };
};
