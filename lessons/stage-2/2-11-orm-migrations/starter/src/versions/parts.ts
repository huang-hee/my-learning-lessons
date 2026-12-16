// 新版的消息内容：几段内容排成一个数组，每段是文字或图片。v2、v3 共用。

export type Part = { type: 'text'; text: string } | { type: 'image'; url: string };

export interface MessageV2 {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  parts: Part[];
  createdAt: string;
}

/** 把各段文字连起来：给只认文字的旧版代码看。图片没法变成文字，只能丢掉 */
export function textOf(parts: readonly Part[]): string {
  return parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
}
