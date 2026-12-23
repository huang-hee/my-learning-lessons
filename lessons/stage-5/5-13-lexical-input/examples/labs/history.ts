import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  HISTORY_PUSH_TAG,
  UNDO_COMMAND,
  type LexicalEditor,
} from 'lexical';
import { $createReference } from '../../solution/src/ui/composer/reference.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const text = (editor: LexicalEditor) => editor.read(() => $getRoot().getTextContent());

async function type(editor: LexicalEditor, content: string) {
  for (const char of content) {
    editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, char);
    await wait(20);
  }
}

/** 打「请核对」，停一会儿，再打「@差」，马上换成引用，然后一直撤销 */
async function record(editor: LexicalEditor, tag?: string): Promise<string> {
  editor.update(
    () => {
      const paragraph = $createParagraphNode();
      $getRoot().clear().append(paragraph);
      paragraph.select();
    },
    { discrete: true },
  );
  await wait(1100);
  await type(editor, '请核对');
  await wait(1100);
  await type(editor, '@差');
  editor.update(
    () => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      const node = selection.anchor.getNode();
      const end = selection.anchor.offset;
      selection.setTextNodeRange(node as never, end - 2, node as never, end);
      const reference = $createReference({ id: 'expense-policy/2', label: '差旅制度 v2' });
      selection.insertNodes([reference, $createTextNode(' ')]);
    },
    { discrete: true, ...(tag && { tag }) },
  );
  const steps = [text(editor)];
  while (steps.at(-1)) {
    editor.dispatchCommand(UNDO_COMMAND, undefined);
    steps.push(text(editor));
  }
  return steps.map((step) => `「${step}」`).join(' → ');
}

export async function run(editor: LexicalEditor): Promise<string[]> {
  return [
    `不加标记\t${await record(editor)}`,
    `HISTORY_PUSH_TAG\t${await record(editor, HISTORY_PUSH_TAG)}`,
  ];
}
