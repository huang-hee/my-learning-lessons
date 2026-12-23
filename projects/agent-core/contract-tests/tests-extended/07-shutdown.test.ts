import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { unsupportedWhen } from '../../../../packages/lesson-kit/src/unsupported/index.ts';
import { expectContiguous, readUntilClosed } from '../src/harness/events.ts';
import { startForThisTest, textThenNotes, waitForApproval } from '../src/harness/fixtures.ts';
import { openStalled } from '../src/harness/stalled.ts';
import { createTempDir, isWindows, restartTestTimeout } from '../src/harness/target.ts';

const itWithSignals = unsupportedWhen(it, isWindows, 'Windows 没有 SIGTERM 信号');

/**
 * 补发停在中途、之后又写入了新事件，这时收到 SIGTERM。时机不靠等待时间：
 * - 历史里有几条很大的事件，合计 6 MiB 左右，超过系统给一条连接的收发缓冲。连上之后先不读，补发就停在中途；
 * - 批准第一条笔记，等任务停在第二条的确认，新事件都已经写入、通知给了这条连接。
 *
 * 关服时可以少发，剩下的由重连补。但客户端用收到的最后一个序号续传，中间跳过的就再也要不回来了。
 */
describe('第 7 步 续传：补发途中关服', () => {
  itWithSignals(
    '补发途中收到 SIGTERM：已经发出的事件序号连续，重启后续传能补齐剩下的（Windows 没有这个信号，跳过）',
    async ({ onTestFinished }) => {
      const dbPath = join(createTempDir(), 'agent-core.db');
      const { target, api } = await startForThisTest(onTestFinished, { dbPath });
      const history = [
        { chunks: 6, size: 512 * 1024 },
        { chunks: 1500, size: 1 },
      ];
      const run = await api.createRun(textThenNotes(history, 2));
      const first = await waitForApproval(api, run.id);
      const stalled = await openStalled(`${api.baseUrl}/v1/runs/${run.id}/events`, api.key!);
      await api.approve(run.id, first.callId);
      await waitForApproval(api, run.id, first.lastSeq);

      target.kill('SIGTERM');
      const received = (await stalled.resume()).map((seq) => ({ seq }));
      expectContiguous(received, 1, '关服前收到的事件');
      const exit = await Promise.race([target.exited, sleep(5000)]);
      expect(exit, '进程应在 5 秒内以退出码 0 结束').toEqual({ code: 0, signal: null });

      const second = await startForThisTest(onTestFinished, { dbPath });
      const cursor = String(received.at(-1)?.seq ?? 0);
      const rest = await readUntilClosed(
        await second.api.openEvents(run.id, { lastEventId: cursor }),
      );
      expectContiguous(
        [...received, ...rest],
        1,
        `关服前收到的事件，加上重启后带 Last-Event-ID: ${cursor} 续传的`,
      );
      expect(rest.at(-1)).toMatchObject({
        type: 'run.failed',
        data: { error: { code: 'server_restarted' } },
      });
    },
    // 大段文字要逐条入库，两次启动之外再留 30 秒
    restartTestTimeout() + 30_000,
  );
});
