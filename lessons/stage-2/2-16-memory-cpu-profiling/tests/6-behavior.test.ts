import { test } from 'vitest';
import type * as ModelModule from '../solution/src/fake-model.ts';
import type * as MarkdownModule from '../solution/src/markdown.ts';
import type * as MessagesModule from '../solution/src/messages.ts';
import type * as RenderModule from '../solution/src/render.ts';
import type * as ReplyModule from '../solution/src/reply.ts';
import type * as SettingsModule from '../solution/src/settings.ts';
import type * as TokensModule from '../solution/src/tokens.ts';
import { checkAll, targetFile } from './support.ts';

const load = <T>(name: string) => import(targetFile(name)) as Promise<T>;
const { renderMessage } = await load<typeof RenderModule>('render.ts');
const { markdownToHtml } = await load<typeof MarkdownModule>('markdown.ts');
const { getMessage, getHistory, messageAt } = await load<typeof MessagesModule>('messages.ts');
const { streamReply } = await load<typeof ReplyModule>('reply.ts');
const { currentSettings, updateSettings } = await load<typeof SettingsModule>('settings.ts');
const { createFakeModel } = await load<typeof ModelModule>('fake-model.ts');
const { countTokens, fitToContext } = await load<typeof TokensModule>('tokens.ts');

/** 参考做法：从后往前累加，找到放得下的最长的一段 */
function expectedFit(messages: MessagesModule.ChatMessage[], max: number): number {
  let total = messages.reduce((sum, m) => sum + countTokens(m.content), 0);
  let start = 0;
  while (messages.length - start > 1 && total > max)
    total -= countTokens(messages[start++]!.content);
  return start;
}

test('功能不变：渲染结果、设置改动在回复中途生效、截断的结果都和原来一样', async () => {
  const problems: string[] = [];
  // 渲染
  for (const id of ['msg_1', 'msg_42', 'msg_42']) {
    const html = renderMessage(id)?.html;
    if (html !== markdownToHtml(getMessage(id)!.content))
      problems.push(`renderMessage('${id}') 的 html 和原来的不一样`);
  }
  if (renderMessage('nope') !== null) problems.push("renderMessage('nope') 应该返回 null");

  // 回复：读到第 3 段时改设置，后面的段落要用新温度
  const original = currentSettings();
  const chunks: string[] = [];
  const reply = streamReply('ses_b', '你好', createFakeModel({ chunks: 6 }));
  for (;;) {
    const next = await reply.next();
    if (next.done === true) {
      if (next.value?.text() !== chunks.join(''))
        problems.push('streamReply 结束时返回的 TurnState 里没有完整的回答');
      break;
    }
    chunks.push(next.value);
    if (chunks.length === 3) updateSettings({ ...original, temperature: 0.2 });
  }
  updateSettings(original);
  if (chunks.length !== 6) problems.push(`回复应该有 6 段，实际 ${chunks.length} 段`);
  if (!chunks.slice(3).every((c) => c.includes('温度 0.2'))) {
    problems.push('回复中途改了设置，后面的段落没有用上新温度：监听器不能删掉，要在结束时移除');
  }

  // 截断
  const cases: [MessagesModule.ChatMessage[], number][] = [
    [getHistory(80), 3000],
    [getHistory(80), 1_000_000],
    [[messageAt(1, 5000)], 10],
    [[], 100],
    [getHistory(30, 50), 0],
  ];
  for (const [messages, max] of cases) {
    const got = fitToContext(messages, max);
    const start = expectedFit(messages, max);
    const same =
      got.length === messages.length - start && got.every((m, i) => m === messages[start + i]);
    if (!same) {
      problems.push(
        `fitToContext(${messages.length} 条消息, ${max}) 应该留下最后 ${messages.length - start} 条，实际留下 ${got.length} 条`,
      );
    }
  }
  checkAll(problems, '修完以后，三个接口的结果和修之前一样');
});
