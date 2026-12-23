import type { NodeKey } from 'lexical';

/** 光标左边正在输入的查询词，例如「@差旅」「/标准 杭」 */
export interface Trigger {
  key: NodeKey;
  start: number;
  end: number;
  term: string;
}

/** 可以引用的一份文档。id 带版本，标签只给人看 */
export interface Reference {
  id: string;
  label: string;
}

/** 内容的一小段。没有 kind 的就是文字，写着什么都只是字 */
export interface Piece {
  text: string;
  /** 引用的文档 */
  ref?: string;
  /** 链接、行首的记号（「## 」「  - 」「> 」）、代码块 */
  kind?: 'link' | 'mark' | 'code' | undefined;
  /** 链接的地址 */
  href?: string;
}

/** 消息的附件。粘贴的长文字也是附件，text 是它的内容；图片和文件没有 text */
export interface Attachment {
  name: string;
  size: number;
  text?: string;
}

/** 选中一条建议之后要做的事 */
export type Effect =
  | { type: 'reference'; reference: Reference }
  | { type: 'text'; text: string }
  | { type: 'run'; run: () => void };

export interface Choice {
  id: string;
  label: string;
  detail: string;
  effect: Effect;
}

/** 从服务端取建议。signal 中止之后，结果不会再用 */
export type LoadChoices = (signal: AbortSignal) => Promise<Choice[]>;

export interface Menu {
  trigger: Trigger;
  status: 'loading' | 'ready' | 'failed';
  choices: Choice[];
  index: number;
}

/** 引用现在的状态。没有记录的按正常显示 */
export type ReferenceState = 'ok' | 'deleted' | 'forbidden';
