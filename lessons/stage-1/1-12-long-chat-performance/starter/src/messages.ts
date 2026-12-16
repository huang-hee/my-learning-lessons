/** 示例页用的假消息：用户和助手交替，长短不一，有的带代码。同样的条数每次生成的内容都一样 */
export interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

const SENTENCES = [
  '先把问题拆成几步，每一步都能单独验证。',
  '流式输出的每一片都要追加到最后一条消息上。',
  '列表很长的时候，真正的瓶颈往往是 DOM 节点的数量。',
  '滚动时只渲染看得见的部分，其余的用占位撑出高度。',
  '高度没量过的消息先按估计值算，量到以后再修正。',
  '用户往上翻看历史时，新内容不应该把他拉回底部。',
  '这个结论只在同一台机器上前后对比才有意义。',
  '读屏软件和页内查找只能看到已经渲染出来的内容。',
];

const CODE =
  'const first = heights.indexAt(scrollTop);\nconst last = heights.indexAt(scrollTop + viewport);';

/** 可重复的伪随机数 */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

export function createMessages(count: number): Message[] {
  const random = seeded(42);
  return Array.from({ length: count }, (_, index) => {
    const role = index % 2 === 0 ? 'user' : 'assistant';
    const sentences = role === 'user' ? 1 + Math.floor(random() * 2) : 1 + Math.floor(random() * 6);
    let text = Array.from(
      { length: sentences },
      () => SENTENCES[Math.floor(random() * SENTENCES.length)]!,
    ).join('');
    if (role === 'assistant' && random() < 0.2) text += `\n\n${CODE}`;
    return { id: `m${index}`, role, text: `#${index + 1} ${text}` };
  });
}

/** 「开始生成」时逐字播放的回复 */
export const STREAMING_REPLY = SENTENCES.join('').repeat(6);
