import { monaco } from '../../solution/src/ui/editor/monaco.ts';

/** 受控写法：内容变了就交给上层，上层的新值回来时和编辑器对不上，就 setValue */
export async function run(box: HTMLElement): Promise<string[]> {
  const model = monaco.editor.createModel('备注：', 'plaintext');
  const view = monaco.editor.create(box, { model });
  view.setPosition({ lineNumber: 1, column: 4 });
  // #region echo
  let fromParent = false;
  model.onDidChangeContent(() => {
    if (fromParent) return;
    const value = model.getValue();
    // 上层晚一点才把这个值传回来，例如中间隔着 startTransition 或一次请求
    setTimeout(() => {
      if (model.getValue() === value) return;
      fromParent = true;
      model.setValue(value);
      fromParent = false;
    }, 50);
  });
  // #endregion echo
  for (const text of ['住', '两', '晚']) {
    view.trigger('keyboard', 'type', { text });
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  const at = view.getPosition()!;
  const lines = [
    `依次输入「住」「两」「晚」\t编辑器里是「${model.getValue()}」\t光标在第 ${at.column} 列`,
  ];
  view.dispose();
  model.dispose();
  return lines;
}
