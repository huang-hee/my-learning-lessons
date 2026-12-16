import { test } from 'vitest';
import type * as ModelModule from '../solution/src/fake-model.ts';
import type * as ReplyModule from '../solution/src/reply.ts';
import type * as SettingsModule from '../solution/src/settings.ts';
import { checkAll, drain, targetFile } from './support.ts';

const { streamReply } = (await import(targetFile('reply.ts'))) as typeof ReplyModule;
const { settings } = (await import(targetFile('settings.ts'))) as typeof SettingsModule;
const { createFakeModel } = (await import(targetFile('fake-model.ts'))) as typeof ModelModule;

test('流式回复正常结束、模型出错、中途不读了之后，都不留下 change 监听器', async () => {
  const problems: string[] = [];
  const count = () => settings.listenerCount('change');
  const base = count();

  await drain(streamReply('ses_ok', '你好', createFakeModel({ chunks: 5 })));
  if (count() !== base) problems.push(`正常读完一轮之后，多了 ${count() - base} 个 change 监听器`);

  const before = count();
  try {
    await drain(streamReply('ses_fail', '你好', createFakeModel({ chunks: 5, failAt: 2 })));
  } catch {
    // 模型出错会抛到调用方，这里只看监听器
  }
  if (count() !== before)
    problems.push(`模型中途出错之后，多了 ${count() - before} 个 change 监听器`);

  const beforeBreak = count();
  for await (const chunk of streamReply('ses_gone', '你好', createFakeModel({ chunks: 5 }))) {
    void chunk;
    break; // 客户端断开时，Fastify 也是这样不再往下读
  }
  if (count() !== beforeBreak) {
    problems.push(
      `读了一段就不读了（客户端断开）之后，多了 ${count() - beforeBreak} 个 change 监听器`,
    );
  }
  checkAll(problems, '每一轮结束（不管怎样结束）都把自己加的监听器移除');
});
