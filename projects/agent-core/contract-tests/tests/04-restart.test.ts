import { symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { expectContiguous, readEvents, readUntilClosed } from '../src/harness/events.ts';
import { runToEnd, scenario, startForThisTest } from '../src/harness/fixtures.ts';
import { unsupportedWhen } from '../../../../packages/lesson-kit/src/unsupported/index.ts';
import {
  createTempDir,
  isWindows,
  restartTestTimeout,
  spawnTarget,
  startupTimeoutMs,
  type ExitInfo,
  type Target,
} from '../src/harness/target.ts';

function newDbPath(): string {
  return join(createTempDir(), 'agent-core.db');
}

async function exitWithin(target: Target, ms: number): Promise<ExitInfo | undefined> {
  return Promise.race([target.exited, sleep(ms).then(() => undefined)]);
}

// Windows 没有 SIGTERM / SIGINT，建符号链接要额外权限；这几条的行为由 macOS / Linux 上的运行保证
const itWithSignals = unsupportedWhen(it, isWindows, 'Windows 没有 SIGTERM 和 SIGINT 信号');
const itWithLinks = unsupportedWhen(it, isWindows, 'Windows 建符号链接要额外权限');

// 每条用例有独立的数据文件、端口和子进程，可以并行等待启动和退出。
describe.concurrent('第 4 步 执行器：退出与重启', () => {
  itWithSignals(
    '收到 SIGTERM 后关闭事件流连接并以退出码 0 结束；重启后任务变为 server_restarted（Windows 没有这个信号，跳过）',
    async ({ onTestFinished }) => {
      const dbPath = newDbPath();
      const { target, api } = await startForThisTest(onTestFinished, { dbPath });
      const run = await api.createRun(scenario('slow'));
      const stream = await api.openEvents(run.id);
      onTestFinished(() => stream.close());
      await readEvents(stream, { until: (event) => event.type === 'message.delta' });

      target.kill('SIGTERM');
      const exit = await exitWithin(target, 5000);
      expect(exit, '进程应在 5 秒内退出').toBeDefined();
      expect(exit, `正常停机的退出码应为 0；服务的输出：\n${target.logs()}`).toEqual({
        code: 0,
        signal: null,
      });
      // 连接被关闭：继续读会很快读到结束，而不是一直等下去
      await readEvents(stream, { timeoutMs: 2000 });
      expect(stream.closed).toBe(true);

      const second = await startForThisTest(onTestFinished, { dbPath });
      expect(await second.api.getRun(run.id)).toMatchObject({
        status: 'failed',
        error: { code: 'server_restarted' },
      });
    },
    restartTestTimeout(),
  );

  itWithSignals(
    '收到 SIGINT 后以退出码 0 结束（Windows 没有这个信号，跳过）',
    async ({ onTestFinished }) => {
      const { target } = await startForThisTest(onTestFinished, { dbPath: newDbPath() });
      target.kill('SIGINT');
      const exit = await exitWithin(target, 5000);
      expect(exit, '进程应在 5 秒内以退出码 0 结束').toEqual({ code: 0, signal: null });
    },
    restartTestTimeout(),
  );

  it(
    '重启后，未结束的任务变为 failed（server_restarted），并补写 run.failed 事件',
    async ({ onTestFinished }) => {
      const dbPath = newDbPath();
      const first = await startForThisTest(onTestFinished, { dbPath });
      const running = await first.api.createRun(scenario('slow'));
      await first.api.waitForRun(running.id, (run) => run.last_seq >= 3);
      await first.target.stop();

      const second = await startForThisTest(onTestFinished, { dbPath });
      const run = await second.api.getRun(running.id);
      expect(run.status).toBe('failed');
      expect(run.error?.code).toBe('server_restarted');
      expect(run.ended_at).not.toBeNull();
      expect(run.last_seq).toBeGreaterThan(3);

      const events = await readUntilClosed(await second.api.openEvents(running.id));
      expectContiguous(events);
      expect(events.at(-1)).toMatchObject({
        type: 'run.failed',
        data: { error: { code: 'server_restarted' } },
      });
      expect(events.filter((event) => event.type === 'run.failed')).toHaveLength(1);
    },
    restartTestTimeout(),
  );

  it(
    '重启后，已结束任务的事件和会话消息仍可读取，内容不变',
    async ({ onTestFinished }) => {
      const dbPath = newDbPath();
      const first = await startForThisTest(onTestFinished, { dbPath });
      const { run, events } = await runToEnd(first.api, scenario('default'));
      const messages = await first.api.messages(run.session_id);
      await first.target.stop();

      const second = await startForThisTest(onTestFinished, { dbPath });
      expect(await second.api.getRun(run.id)).toEqual(run);
      expect(await readUntilClosed(await second.api.openEvents(run.id))).toEqual(events);
      expect(await second.api.messages(run.session_id)).toEqual(messages);
    },
    restartTestTimeout(),
  );

  itWithLinks(
    '通过符号链接指到同一个数据文件，也不能启动第二个实例（Windows 建链接要额外权限，跳过）',
    async ({ onTestFinished }) => {
      const dbPath = newDbPath();
      const first = await startForThisTest(onTestFinished, { dbPath });
      const run = await first.api.createRun(scenario('slow'));
      await first.api.waitForRun(run.id, (current) => current.status === 'running');

      const alias = join(dirname(dbPath), 'alias.db');
      symlinkSync(dbPath, alias);
      const second = await spawnTarget({ dbPath: alias });
      onTestFinished(() => second.stop());
      const exit = await exitWithin(second, startupTimeoutMs());
      expect(exit, '第二个实例应发现数据文件已被占用并退出').toBeDefined();
      expect(exit?.code, `第二个实例的退出码应非 0；它的输出：\n${second.logs()}`).not.toBe(0);
      expect(['running', 'completed']).toContain((await first.api.getRun(run.id)).status);
    },
    restartTestTimeout(),
  );

  itWithLinks(
    'DB_PATH 是目标不存在的符号链接时启动失败（Windows 建链接要额外权限，跳过）',
    async ({ onTestFinished }) => {
      const dir = createTempDir();
      const dbPath = join(dir, 'alias.db');
      symlinkSync(join(dir, 'missing.db'), dbPath);
      const target = await spawnTarget({ dbPath });
      onTestFinished(() => target.stop());
      const exit = await exitWithin(target, startupTimeoutMs());
      expect(exit, '服务应退出').toBeDefined();
      expect(exit?.code).not.toBe(0);
    },
    restartTestTimeout(),
  );

  it(
    '进程被强制结束后可以立即重启：不会被残留的锁挡住，未结束的任务变为 server_restarted',
    async ({ onTestFinished }) => {
      const dbPath = newDbPath();
      const first = await startForThisTest(onTestFinished, { dbPath });
      const running = await first.api.createRun(scenario('slow'));
      await first.api.waitForRun(running.id, (run) => run.last_seq >= 2);
      first.target.kill('SIGKILL');
      expect(await exitWithin(first.target, 5000), '强制结束后进程应退出').toBeDefined();

      const second = await startForThisTest(onTestFinished, { dbPath });
      expect(await second.api.getRun(running.id)).toMatchObject({
        status: 'failed',
        error: { code: 'server_restarted' },
      });
    },
    restartTestTimeout(),
  );

  it(
    '同一个数据文件已有实例在运行时，第二个实例退出（退出码非 0），不改动第一个实例的任务',
    async ({ onTestFinished }) => {
      const dbPath = newDbPath();
      const first = await startForThisTest(onTestFinished, { dbPath });
      // slow 场景要输出约 15 秒；只看任务有没有被改成 failed，不看它是否已经结束，
      // 这样不管第二个实例启动多慢，只要它动了数据（把任务当成上次没结束的），这里都能发现
      const run = await first.api.createRun(scenario('slow'));
      await first.api.waitForRun(run.id, (current) => current.status === 'running');

      const second = await spawnTarget({ dbPath });
      onTestFinished(() => second.stop());
      const exit = await exitWithin(second, startupTimeoutMs());
      expect(exit, '第二个实例应发现数据文件已被占用并退出').toBeDefined();
      expect(exit?.code, `第二个实例的退出码应非 0；它的输出：\n${second.logs()}`).not.toBe(0);

      const after = await first.api.getRun(run.id);
      expect(
        ['running', 'completed'],
        `第一个实例的任务不应被第二个实例改成 failed（server_restarted），实际：${JSON.stringify(after)}`,
      ).toContain(after.status);
    },
    restartTestTimeout(),
  );
});
