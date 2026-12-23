import { monaco } from '../../solution/src/ui/editor/monaco.ts';

type Editor = monaco.editor.IStandaloneCodeEditor;
type Model = monaco.editor.ITextModel;

const text = '{ "金额": 980 }';
const whole = (model: Model) => [{ range: model.getFullModelRange(), text }];

// #region ways
const ways: Record<string, (view: Editor, model: Model) => void> = {
  setValue: (_view, model) => model.setValue(text),
  applyEdits: (_view, model) => model.applyEdits(whole(model)),
  pushEditOperations: (_view, model) => {
    model.pushStackElement();
    model.pushEditOperations(null, whole(model), () => null);
    model.pushStackElement();
  },
  executeEdits: (view, model) => {
    view.pushUndoStop();
    view.executeEdits('fill', whole(model));
    view.pushUndoStop();
  },
  'executeEdits（只读时）': (view, model) => {
    view.updateOptions({ readOnly: true });
    view.executeEdits('fill', whole(model));
    view.updateOptions({ readOnly: false });
  },
};
// #endregion ways

/** 用户先把 600 改成 650，程序再整段写入 980，然后按一次撤销 */
export function run(box: HTMLElement): string[] {
  return Object.entries(ways).map(([name, write]) => {
    const model = monaco.editor.createModel('{ "金额": 600 }', 'json');
    const view = monaco.editor.create(box, { model });
    const number = new monaco.Range(1, 9, 1, 12);
    view.executeEdits('user', [{ range: number, text: '650' }]);
    view.pushUndoStop();
    model.deltaDecorations([], [{ range: number, options: { inlineClassName: 'note' } }]);
    write(view, model);
    const after = model.getValue();
    const kept = model.getAllDecorations().filter((one) => one.options.inlineClassName === 'note');
    view.trigger('user', 'undo', null);
    const undone = model.getValue();
    view.dispose();
    model.dispose();
    return `${name}\t写入后 ${after}\t标记剩 ${kept.length} 个\t按一次撤销 ${undone}`;
  });
}
