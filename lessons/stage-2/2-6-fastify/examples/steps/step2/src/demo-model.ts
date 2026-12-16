// 取自 2.5 的 src/demo-model.ts
// 演示用的「模型」：把一段固定的回复每 300 毫秒吐出一个短语。
// 它和真实模型一样响应 signal：取消后立刻停下。每一片都打印出来，方便看出模型什么时候停。
import { setTimeout as sleep } from 'node:timers/promises';
import type { ChatModel } from './model.ts';

const REPLY = [
  '你好，',
  '我是',
  '一个',
  '演示用的',
  '模型。\n',
  '每隔',
  ' 300 毫秒',
  '给出',
  '一小段',
  '文字。',
];

export const demoModel: ChatModel = async function* (messages, signal) {
  const question = messages.at(-1)?.content ?? '';
  console.log(`[模型] 收到问题：${question}`);
  let index = 0;
  try {
    for (const text of REPLY) {
      // sleep 收到已取消的 signal 会立刻抛出 AbortError，生成器就此结束
      await sleep(300, undefined, { signal });
      index += 1;
      console.log(`[模型] 生成第 ${index} 片`);
      yield text;
    }
  } finally {
    console.log(signal.aborted ? `[模型] 被取消，共生成 ${index} 片` : '[模型] 生成完毕');
  }
};
