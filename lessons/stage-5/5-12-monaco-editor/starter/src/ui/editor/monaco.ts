// 语言包给全局写入一张文案表，编辑器的模块在执行时读它，所以必须排在最前面
import 'monaco-editor/nls/lang/zh-cn.js';
import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/register.all.js';
import { getWorker, jsonDefaults } from 'monaco-editor/languages/features/json/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';

globalThis.MonacoEnvironment = {
  getWorker(_moduleId, label) {
    return label === 'json' ? new JsonWorker() : new EditorWorker();
  },
};

// 内置校验只有英文提示，也不认识业务规则。这里只用它的语法树、字段补全和悬停说明
jsonDefaults.setDiagnosticsOptions({ validate: false });

let known: readonly { name: string }[] | null = null;

/** 让 JSON 语言服务知道每个文件的 Schema，用于补全字段名和悬停说明 */
export function registerSchemas(files: readonly { name: string; schema?: object }[]) {
  // 每次改设置，JSON worker 都要重启一次。还是那几个文件就不用再登记
  if (files === known) return;
  known = files;
  jsonDefaults.setDiagnosticsOptions({
    validate: false,
    schemas: files.flatMap(({ name, schema }) =>
      schema ? [{ uri: `inmemory://schemas/${name}`, fileMatch: [`**/${name}`], schema }] : [],
    ),
  });
}

export { getWorker as getJsonWorker, monaco };
