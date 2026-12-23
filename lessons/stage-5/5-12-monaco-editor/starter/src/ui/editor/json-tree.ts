import type { ASTNode } from 'monaco-editor/languages/features/json/register.js';
import type { Problem } from '../editor-types.ts';
import { getJsonWorker, monaco } from './monaco.ts';

export type Model = monaco.editor.ITextModel;
/** 已经找到位置的问题 */
export type Placed = Problem & { range: monaco.IRange };

type Point = { line: number; character: number };
/** worker 返回的语法树还带着语法错误，类型声明里没有写出来 */
export interface Parsed {
  root?: ASTNode;
  syntaxErrors?: { code?: number; range: { start: Point; end: Point } }[];
}

// #region parse
/** 让 JSON worker 解析模型此刻的文本。等结果的时候文本可能又变了，由调用方核对 */
export async function parseJson(model: Model): Promise<Parsed> {
  const connect = await getJsonWorker();
  const worker = await connect(model.uri);
  return ((await worker.parseJSONDocument(model.uri.toString())) as Parsed | null) ?? {};
}
// #endregion parse

const syntaxMessages: Record<number, string> = {
  258: '字符串缺少结尾的引号',
  513: '这里要写字段名',
  514: '两项之间缺少逗号',
  515: '字段名后面缺少冒号',
  516: '这里要写一个值',
  517: '缺少逗号，或者没有写结尾的 ]',
  518: '缺少逗号，或者没有写结尾的 }',
  519: '最后一项后面多了逗号',
  521: 'JSON 里不能写注释',
  528: '字段名要用双引号',
};

/** 第一处语法错误。后面的错误多半是它引起的，不一起列出来 */
export function syntaxProblem({ syntaxErrors = [] }: Parsed): Placed | undefined {
  const [first] = syntaxErrors;
  if (!first) return undefined;
  const { start, end } = first.range;
  return {
    message: syntaxMessages[first.code ?? 0] ?? 'JSON 格式有误',
    range: {
      startLineNumber: start.line + 1,
      startColumn: start.character + 1,
      endLineNumber: end.line + 1,
      endColumn: end.character + 1,
    },
  };
}

/** 从第几个字符到第几个字符，换成行列位置。跨行的只取第一行，免得全文都画上波浪线 */
export function rangeOf(model: Model, start: number, end: number): monaco.IRange {
  const from = model.getPositionAt(start);
  const to = model.getPositionAt(end);
  if (from.lineNumber === to.lineNumber) return monaco.Range.fromPositions(from, to);
  const line = from.lineNumber;
  return new monaco.Range(line, from.column, line, model.getLineMaxColumn(line));
}
