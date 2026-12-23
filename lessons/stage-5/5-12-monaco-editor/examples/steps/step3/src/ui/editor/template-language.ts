import type { Variable } from '../editor-types.ts';
import { monaco } from './monaco.ts';
import { registerQuickFix } from './quick-fix.ts';

const LANGUAGE = 'prompt-template';

// #region language
monaco.languages.register({ id: LANGUAGE });
monaco.languages.setLanguageConfiguration(LANGUAGE, {
  brackets: [['{{', '}}']],
  autoClosingPairs: [{ open: '{{', close: '}}' }],
  wordPattern: /[\w.]+/,
});
monaco.languages.setMonarchTokensProvider(LANGUAGE, {
  tokenizer: {
    root: [
      [/^#.*$/, 'heading'],
      [/\{\{/, { token: 'brace', next: '@variable' }],
      [/[^{#]+|[{#]/, ''],
    ],
    variable: [
      [/\}\}/, { token: 'brace', next: '@pop' }],
      [/[\w.]+/, 'variable'],
      [/$/, { token: '', next: '@pop' }],
      [/./, ''],
    ],
  },
});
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
/** 每个模型能用哪些变量。提供器对这种语言的所有模型生效，靠它区分 */
const scopes = new Map<string, readonly Variable[]>();
let registered: monaco.IDisposable[] = [];

const completion: monaco.languages.CompletionItemProvider = {
  triggerCharacters: ['{', '.'],
  provideCompletionItems(model, position) {
    const variables = scopes.get(model.uri.toString()) ?? [];
    const line = model.getLineContent(position.lineNumber);
    const typed = /\{\{\s*([\w.]*)$/.exec(line.slice(0, position.column - 1));
    if (!typed) return { suggestions: [] };
    // 光标右边剩下的半个变量名和自动补上的 }} 一起换掉，选完光标正好停在 }} 后面
    const [rest = ''] = /^[\w.]*(\s*\}{1,2})?/.exec(line.slice(position.column - 1)) ?? [];
    const range = new monaco.Range(
      position.lineNumber,
      position.column - typed[1]!.length,
      position.lineNumber,
      position.column + rest.length,
    );
    return {
      suggestions: variables.map(({ name, detail, sample }) => ({
        label: name,
        kind: monaco.languages.CompletionItemKind.Variable,
        detail,
        documentation: `示例值：${sample}`,
        insertText: `${name}}}`,
        range,
      })),
    };
  },
};
// #endregion completion

// #region hover
const hover: monaco.languages.HoverProvider = {
  provideHover(model, position) {
    const word = model.getWordAtPosition(position)?.word;
    const variable = scopes.get(model.uri.toString())?.find(({ name }) => name === word);
    return variable && { contents: [{ value: `${variable.detail}，示例值：${variable.sample}` }] };
  },
};
// #endregion hover

// #region attach
export function attachVariables(
  model: monaco.editor.ITextModel,
  variables: readonly Variable[],
): monaco.IDisposable {
  if (scopes.size === 0) {
    registered = [
      monaco.languages.registerCompletionItemProvider(LANGUAGE, completion),
      monaco.languages.registerHoverProvider(LANGUAGE, hover),
      registerQuickFix(LANGUAGE),
    ];
  }
  const key = model.uri.toString();
  scopes.set(key, variables);
  return {
    dispose() {
      scopes.delete(key);
      if (scopes.size > 0) return;
      registered.forEach((provider) => provider.dispose());
      registered = [];
    },
  };
}
// #endregion attach
