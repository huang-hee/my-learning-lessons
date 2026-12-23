import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  DELETE_CHARACTER_COMMAND,
  type LexicalEditor,
  type LexicalNode,
} from 'lexical';
import { $createReference } from '../../solution/src/ui/composer/reference.ts';
import { $createPill } from './pill-node.tsx';

const kinds: Record<string, () => LexicalNode> = {
  普通文字: () => $createTextNode('@差旅制度 v2').toggleUnmergeable(),
  'token 文字': () => $createReference({ id: 'expense-policy/2', label: '差旅制度 v2' }),
  装饰节点: () => $createPill(),
};

/** 依次放进「按…核对」，看光标停在引用后面时退格删掉什么，全选之后得到什么文字 */
export function run(editor: LexicalEditor): string[] {
  editor.getRootElement()!.focus();
  return Object.entries(kinds).map(([name, $createNode]) => {
    let copied = '';
    editor.update(
      () => {
        const node = $createNode();
        const after = $createTextNode('核对');
        const paragraph = $createParagraphNode().append($createTextNode('按'), node, after);
        $getRoot().clear().append(paragraph);
        copied = $getRoot().getTextContent();
        after.select(0, 0);
      },
      { discrete: true },
    );
    editor.dispatchCommand(DELETE_CHARACTER_COMMAND, true);
    const rest = editor.read(() => {
      const selection = $getSelection();
      const kind = $isRangeSelection(selection) ? '光标' : '选中了整个节点';
      return `${$getRoot().getTextContent()}（${kind}）`;
    });
    return `${name}\t全文文字 ${copied}\t退格一次 ${rest}`;
  });
}
