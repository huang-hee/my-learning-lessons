export type Monaco = typeof import('monaco-editor');

export interface Surface {
  replaceDraft(text: string): void;
  dispose(): void;
}

export interface EditEvents {
  onDraftChange: (text: string) => void;
  onDiagnostics: (messages: string[]) => void;
}

export const draftFile = 'draft-parameters.json';

export const mountEdit: (
  monaco: Monaco,
  host: HTMLElement,
  text: string,
  events: EditEvents,
) => Surface = () => {
  // 第二步，创建 JSON 草稿模型和视图。
  return { replaceDraft() {}, dispose() {} };
};
