import type { Variable } from '../editor-types.ts';
import { monaco } from './monaco.ts';

const LANGUAGE = 'prompt-template';

// #region language
monaco.languages.register({ id: LANGUAGE });
// 第三步：花括号配对和语法高亮
// #endregion language

// #region theme
const rules = (variable: string, heading: string) => [
  { token: 'variable.prompt-template', foreground: variable },
  { token: 'brace.prompt-template', foreground: variable },
  { token: 'heading.prompt-template', foreground: heading, fontStyle: 'bold' },
];
monaco.editor.defineTheme('workbench-light', {
  base: 'vs',
  inherit: true,
  rules: rules('0b6b5f', '1f4a7a'),
  colors: {},
});
monaco.editor.defineTheme('workbench-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: rules('7fd6c6', '9cc7f2'),
  colors: {},
});
// #endregion theme

// #region completion
// #endregion completion

// #region hover
// #endregion hover

// #region attach
export function attachVariables(
  model: monaco.editor.ITextModel,
  variables: readonly Variable[],
): monaco.IDisposable {
  void model;
  void variables;
  // 第三步：注册补全和悬停，最后一个模型关闭时注销
  return { dispose() {} };
}
// #endregion attach
