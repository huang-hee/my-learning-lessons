// 假的消息库：按编号生成固定的内容，不用数据库。这个文件是现成的，练习里不用改。

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const PHRASES = [
  '这个问题可以从三个方面来看',
  'The quick brown fox jumps over the lazy dog',
  '先确认一下需求的边界',
  'retry with exponential backoff',
  '把数据按会话分组以后再排序',
  'status code 503 means try again later',
  '我们换一种更稳妥的写法',
];

/** 第 n 条消息：内容由编号决定，每条不一样，大约 chars 个字符 */
export function messageAt(n: number, chars = 2000): ChatMessage {
  const parts: string[] = [];
  let length = 0;
  for (let i = 0; length < chars; i += 1) {
    const phrase = `${PHRASES[(n * 7 + i) % PHRASES.length]}（${n}-${i}）。`;
    parts.push(phrase);
    length += phrase.length;
  }
  return { id: `msg_${n}`, role: n % 2 === 0 ? 'user' : 'assistant', content: parts.join('') };
}

export function getMessage(id: string): ChatMessage | null {
  const match = /^msg_(\d+)$/.exec(id);
  return match === null ? null : messageAt(Number(match[1]));
}

/** 一个会话的历史：count 条消息，每条 chars 个字符左右 */
export function getHistory(count: number, chars = 300): ChatMessage[] {
  return Array.from({ length: count }, (_, i) => messageAt(i, chars));
}
