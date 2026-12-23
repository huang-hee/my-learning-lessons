import { $createParagraphNode, $getRoot, TextNode, type LexicalEditor } from 'lexical';

const $append = (text: string) => $getRoot().selectEnd().insertText(text);
const read = (editor: LexicalEditor) =>
  editor.getEditorState().read(() => $getRoot().getTextContent());

/** 每打一个字，编辑器自己花多久，把整份内容序列化一遍又要多久。取 50 次的中位数 */
function cost(editor: LexicalEditor, rows: number): string {
  editor.update(
    () => {
      const selection = $getRoot().clear().append($createParagraphNode()).selectEnd();
      selection.insertRawText('请核对杭州两晚的住宿费\n'.repeat(rows));
    },
    { discrete: true },
  );
  const median = (act: () => void) => {
    const times = Array.from({ length: 50 }, () => {
      const start = performance.now();
      act();
      return performance.now() - start;
    });
    return times.sort((left, right) => left - right)[25]!.toFixed(1);
  };
  const typing = median(() => editor.update(() => void $append('字'), { discrete: true }));
  const whole = median(() => JSON.stringify(editor.getEditorState().toJSON()));
  return `${rows} 行：打一个字 ${typing} ms，序列化整份内容 ${whole} ms`;
}

export async function run(editor: LexicalEditor): Promise<string[]> {
  editor.update(() => $getRoot().clear().append($createParagraphNode()), { discrete: true });
  const lines: string[] = [];
  const offUpdate = editor.registerUpdateListener(({ editorState }) =>
    lines.push(`更新监听：${editorState.read(() => $getRoot().getTextContent())}`),
  );
  const offMutation = editor.registerMutationListener(
    TextNode,
    (mutations) => lines.push(`变更监听：${[...mutations.values()].join('、')}`),
    { skipInitialization: true },
  );

  // #region merge
  editor.update(() => $append('请'));
  editor.update(() => $append('核'));
  editor.update(() => $append('对'));
  lines.push(`连着三次 update 之后马上读：「${read(editor)}」`);
  await Promise.resolve();
  lines.push(`微任务之后再读：「${read(editor)}」`);
  editor.update(() => $append('。'), { discrete: true });
  lines.push(`discrete 之后马上读：「${read(editor)}」`);
  // #endregion merge

  offUpdate();
  offMutation();
  lines.push(cost(editor, 20), cost(editor, 2000));
  return lines;
}
