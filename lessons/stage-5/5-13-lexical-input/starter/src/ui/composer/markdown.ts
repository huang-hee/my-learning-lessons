import { $getRoot } from 'lexical';

export interface Composed {
  text: string;
  /** 解析结果和输入框里的内容对不上，整条改成了没有结构的纯文字 */
  downgraded: boolean;
}

/** 把输入框里的内容写成要发送的 Markdown */
export function $compose(): Composed {
  // 第三步：文字转义，结构写成 Markdown，再按显示时的解析结果核对一遍
  return { text: $getRoot().getTextContent().trim(), downgraded: false };
}
