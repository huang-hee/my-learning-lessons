import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/features/json/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';

// 这里故意不注册编辑器功能，只引入编辑器核心和 JSON
globalThis.MonacoEnvironment = {
  getWorker: (_moduleId, label) => (label === 'json' ? new JsonWorker() : new EditorWorker()),
};

export async function run(box: HTMLElement): Promise<string[]> {
  const lines: string[] = [];
  for (const name of ['第一个编辑器', '第二个编辑器']) {
    const model = monaco.editor.createModel('{ "nights": 2 }', 'json');
    const view = monaco.editor.create(box, { model });
    const suggest = view.getAction('editor.action.triggerSuggest');
    lines.push(
      `${name}\t已注册的命令 ${view.getSupportedActions().length} 个\t补全命令${suggest ? '可用' : '不存在'}`,
    );
    // 等 JSON 的语言特性下载完
    await new Promise((resolve) => setTimeout(resolve, 1500));
    view.dispose();
    model.dispose();
  }
  return lines;
}
