import {
  $addUpdateTag,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  COPY_COMMAND,
  CUT_COMMAND,
  mergeRegister,
  PASTE_COMMAND,
  PASTE_TAG,
  type LexicalEditor,
  type LexicalNode,
  type RangeSelection,
} from 'lexical';
import { toPlain } from './markdown.ts';
import { $createReference } from './reference.ts';
import { htmlToPieces } from './rich-text.ts';
import { $fromPiece, $toPiece } from './structure.ts';
import type { Attachment, Piece, Reference } from './types.ts';

/** 编辑器自己的剪贴板格式。别的网页也能写出同样的格式，读的时候不能相信里面的标签 */
const OWN = 'application/x-policy-composer';
/** 一次粘贴超过这么长就变成附件。数的是 UTF-16 码元：一个汉字算一个，多数表情算两个以上 */
export const MAX_TEXT = 2000;

export interface PasteOptions {
  /** 按 id 查当前目录，查不到就不是有效的引用 */
  lookup: (id: string) => Reference | undefined;
  attach: (added: Attachment[]) => void;
}

// #region copy
/** 选中的内容切成一段段：引用记下 id，链接记下地址 */
function $selectedPieces(selection: RangeSelection): Piece[] {
  const [start, end] = selection.isBackward()
    ? [selection.focus, selection.anchor]
    : [selection.anchor, selection.focus];
  return selection.getNodes().flatMap((node): Piece[] => {
    const piece = $toPiece(node);
    if (!piece) return [];
    const from = node.getKey() === start.key ? start.offset : 0;
    const to = node.getKey() === end.key ? end.offset : piece.text.length;
    if (from >= to) return [];
    // 只选中标签的一部分时，复制的是普通文字
    return [to - from === piece.text.length ? piece : { text: piece.text.slice(from, to) }];
  });
}

function $copyPieces(event: ClipboardEvent | KeyboardEvent | null): boolean {
  const selection = $getSelection();
  if (event && 'clipboardData' in event && $isRangeSelection(selection) && !selection.isCollapsed())
    event.clipboardData?.setData(OWN, JSON.stringify($selectedPieces(selection)));
  // 返回 false，让 Lexical 接着写 text/plain，剪切时再删掉原文
  return false;
}
// #endregion copy

// #region own
function parsePieces(data: string): Piece[] | null {
  try {
    const value: unknown = JSON.parse(data);
    const isPiece = (item: unknown): item is Piece =>
      typeof item === 'object' && item !== null && typeof (item as Piece).text === 'string';
    return Array.isArray(value) && value.every(isPiece) ? value : null;
  } catch {
    return null;
  }
}

function $createPiece(piece: Piece, lookup: PasteOptions['lookup']): LexicalNode[] {
  // 标签用目录里的，不用剪贴板里带来的
  const reference = piece.ref ? lookup(piece.ref) : undefined;
  return reference ? [$createReference(reference)] : $fromPiece(piece);
}
// #endregion own

// #region separate
/** 光标的左边（或右边）是不是一行的边界 */
function $atLineEdge(selection: RangeSelection, side: 'left' | 'right'): boolean {
  const { anchor } = selection;
  const node = anchor.getNode();
  const left = side === 'left';
  if ($isElementNode(node)) {
    const neighbor = node.getChildAtIndex(left ? anchor.offset - 1 : anchor.offset);
    return neighbor === null || $isLineBreakNode(neighbor);
  }
  if (anchor.offset !== (left ? 0 : node.getTextContentSize())) return false;
  const neighbor = left ? node.getPreviousSibling() : node.getNextSibling();
  return neighbor === null || $isLineBreakNode(neighbor);
}

/** 标题、列表、代码块要自己占一行。接在别的文字旁边时，先换一行 */
function $separate(selection: RangeSelection, pieces: Piece[]): Piece[] {
  const isBlock = ({ kind }: Piece) => kind === 'mark' || kind === 'code';
  const newline = { text: '\n' };
  const first = pieces[0];
  const lastLine = pieces.slice(pieces.findLastIndex(({ text }) => text === '\n') + 1);
  return [
    ...(first && isBlock(first) && !$atLineEdge(selection, 'left') ? [newline] : []),
    ...pieces,
    ...(lastLine.some(isBlock) && !$atLineEdge(selection, 'right') ? [newline] : []),
  ];
}
// #endregion separate

// #region paste
function $paste(data: DataTransfer, selection: RangeSelection, options: PasteOptions) {
  const insert = (pieces: Piece[]) => {
    if (!selection.isCollapsed()) selection.removeText();
    const separated = $separate(selection, pieces);
    selection.insertNodes(separated.flatMap((piece) => $createPiece(piece, options.lookup)));
  };
  const own = parsePieces(data.getData(OWN));
  if (own) {
    insert(own);
    return;
  }
  const html = data.getData('text/html');
  const plain = data.getData('text/plain').replace(/\r\n?/g, '\n');
  const files = [...data.files].map(({ name, size }) => ({ name, size }));
  // 从文件夹复制文件时，纯文本里是文件名；从表格软件复制时，文字旁边附带一张截图
  if (files.length > 0 && !html) {
    options.attach(files);
    return;
  }
  const pieces = html ? htmlToPieces(html, plain) : [{ text: plain }];
  const text = toPlain(pieces);
  if (!text) options.attach(files);
  else if (text.length > MAX_TEXT)
    options.attach([{ name: '粘贴的文字.txt', size: new Blob([text]).size, text }]);
  else insert(pieces);
}
// #endregion paste

// #region register
export function registerPaste(editor: LexicalEditor, options: PasteOptions): () => void {
  return mergeRegister(
    editor.registerCommand(COPY_COMMAND, $copyPieces, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(CUT_COMMAND, $copyPieces, COMMAND_PRIORITY_HIGH),
    editor.registerCommand(
      PASTE_COMMAND,
      (event) => {
        const selection = $getSelection();
        if (!('clipboardData' in event) || !event.clipboardData || !$isRangeSelection(selection))
          return false;
        event.preventDefault();
        // 有这个标记，撤销时这次粘贴自成一步，菜单也不会因为粘进来的 @ 打开
        $addUpdateTag(PASTE_TAG);
        $paste(event.clipboardData, selection, options);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    ),
  );
}
// #endregion register
