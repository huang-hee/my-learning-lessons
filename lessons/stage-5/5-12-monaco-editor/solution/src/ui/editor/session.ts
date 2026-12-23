import type { CheckResult, EditorFile, Problem } from '../editor-types.ts';
import type { Model } from './json-tree.ts';
import { minimalEdit } from './minimal-edit.ts';
import { monaco, registerSchemas } from './monaco.ts';
import { watchProblems } from './problems.ts';
import { attachVariables } from './template-language.ts';

const SYNC_DELAY = 200;
let sessions = 0;

// #region session-types
export interface SessionOptions {
  files: readonly EditorFile[];
  /** 打开时每个文件的草稿 */
  texts: Readonly<Record<string, string>>;
  /** 停下来一会儿之后，把整段草稿交给 React */
  onSync: (name: string, text: string) => void;
  onProblems: (name: string, result: CheckResult) => void;
}

export interface EditorSession {
  /** 切到一个文件；给了 saved 就和它做差异对比 */
  show: (name: string, saved?: string) => void;
  /** 此刻编辑器里的文本，不经过 React */
  read: (name: string) => string;
  /** 由程序改写内容，用户可以一次撤销 */
  write: (name: string, text: string) => void;
  /** 把服务端返回的字段错误标到对应的行 */
  report: (name: string, problems: readonly Problem[]) => void;
  setReadOnly: (readOnly: boolean) => void;
  setDark: (dark: boolean) => void;
  /** offset 是光标要放在第几个字符后面 */
  focus: (offset?: number) => void;
  dispose: () => void;
}
// #endregion session-types

// #region options
const common = {
  automaticLayout: true,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontSize: 14,
  // 只在 {{ 和字段名处给建议，不拿正文里的词来补全
  wordBasedSuggestions: 'off',
  // Tab 用来离开编辑器，缩进改用 Ctrl/Cmd + ]
  tabFocusMode: true,
} satisfies monaco.editor.IStandaloneEditorConstructionOptions;
// #endregion options

export function openSession(host: HTMLElement, options: SessionOptions): EditorSession {
  const { files, texts, onSync, onProblems } = options;
  const id = ++sessions;
  registerSchemas(files);

  const editPane = host.appendChild(document.createElement('div'));
  const diffPane = host.appendChild(document.createElement('div'));
  diffPane.hidden = true;
  const view = monaco.editor.create(editPane, { ...common, model: null, ariaLabel: '文件内容' });

  // #region document
  function openDocument(file: EditorFile) {
    const uri = monaco.Uri.parse(`inmemory://editor/${id}/${file.name}`);
    const model = monaco.editor.createModel(texts[file.name] ?? '', file.language, uri);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const problems = watchProblems(file, model, (result) => onProblems(file.name, result));
    const variables = file.variables && attachVariables(model, file.variables);
    const changes = model.onDidChangeContent(() => {
      clearTimeout(timer);
      timer = setTimeout(sync, SYNC_DELAY);
    });
    function sync() {
      clearTimeout(timer);
      onSync(file.name, model.getValue());
    }
    return {
      model,
      problems,
      viewState: null as monaco.editor.ICodeEditorViewState | null,
      dispose() {
        sync();
        changes.dispose();
        problems.dispose();
        variables?.dispose();
        model.dispose();
      },
    };
  }

  const documents = new Map<string, ReturnType<typeof openDocument>>();
  function documentOf(name: string) {
    const opened = documents.get(name);
    if (opened) return opened;
    const file = files.find((candidate) => candidate.name === name);
    if (!file) throw new Error(`没有文件 ${name}`);
    const document = openDocument(file);
    documents.set(name, document);
    return document;
  }
  // #endregion document

  // #region diff
  let diffView: monaco.editor.IStandaloneDiffEditor | null = null;
  let original: Model | null = null;

  function closeDiff() {
    diffView?.setModel(null);
    original?.dispose();
    original = null;
  }

  /** 差异视图每次更新选项，都会把两个文本框的名称清空，发现没了就补上 */
  function keepName(editor: monaco.editor.ICodeEditor, ariaLabel: string) {
    const fix = () => {
      if (editor.getOption(monaco.editor.EditorOption.ariaLabel) !== ariaLabel)
        editor.updateOptions({ ariaLabel });
    };
    editor.onDidChangeConfiguration(fix);
    fix();
  }

  function createDiffView() {
    const created = monaco.editor.createDiffEditor(diffPane, {
      ...common,
      originalEditable: false,
      renderSideBySideInlineBreakpoint: 620,
    });
    keepName(created.getOriginalEditor(), '已保存的内容');
    keepName(created.getModifiedEditor(), '草稿');
    return created;
  }

  function openDiff(draft: Model, saved: string) {
    closeDiff();
    // 对比视图建一次就留着，和编辑视图一起销毁
    diffView ??= createDiffView();
    original = monaco.editor.createModel(saved, draft.getLanguageId());
    // 右边直接用正在编辑的模型：在差异里撤回一处，草稿和撤销历史也跟着变
    diffView.setModel({ original, modified: draft });
  }
  // #endregion diff

  // #region current
  let current: string | null = null;
  // #endregion current

  return {
    // #region show
    show(name, saved) {
      const next = documentOf(name);
      // #region switch-file
      if (current !== name) {
        if (current !== null) documentOf(current).viewState = view.saveViewState();
        view.setModel(next.model);
        view.restoreViewState(next.viewState);
        current = name;
      }
      // #endregion switch-file
      if (saved === undefined) closeDiff();
      else openDiff(next.model, saved);
      diffPane.hidden = saved === undefined;
      editPane.hidden = saved !== undefined;
    },
    // #endregion show
    read: (name) => documentOf(name).model.getValue(),
    // #region write
    write(name, text) {
      const { model } = documentOf(name);
      if (model.getValue() === text) return;
      const cursor = current === name ? view.getSelections() : null;
      model.pushStackElement();
      model.pushEditOperations(cursor, [minimalEdit(model, text)], () => null);
      model.pushStackElement();
    },
    // #endregion write
    report: (name, problems) => void documentOf(name).problems.report(problems),
    setReadOnly(readOnly) {
      view.updateOptions({ readOnly });
      diffView?.updateOptions({ readOnly });
    },
    setDark: (dark) => monaco.editor.setTheme(dark ? 'workbench-dark' : 'workbench-light'),
    focus(offset) {
      const target = original ? diffView!.getModifiedEditor() : view;
      const model = target.getModel();
      if (model && offset !== undefined) target.setPosition(model.getPositionAt(offset));
      target.focus();
    },
    // #region dispose
    dispose() {
      closeDiff();
      diffView?.dispose();
      view.dispose();
      for (const document of documents.values()) document.dispose();
      host.replaceChildren();
    },
    // #endregion dispose
  };
}
