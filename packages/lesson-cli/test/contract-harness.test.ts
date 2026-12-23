import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CrashWatch } from '../../lesson-kit/src/crash/index.ts';
import {
  Api,
  cancelCreatedRuns,
} from '../../../projects/agent-core/contract-tests/src/harness/api.ts';
import { expectContiguous } from '../../../projects/agent-core/contract-tests/src/harness/events.ts';

/** 契约测试的工具自己的测试：判的是学习者的服务，说明写错了看运行结果看不出来 */

let runDir: string;
beforeEach(() => {
  runDir = mkdtempSync(join(tmpdir(), '契约 工具-'));
  process.env['CONTRACT_RUN_DIR'] = runDir;
});
afterEach(() => {
  delete process.env['CONTRACT_RUN_DIR'];
  rmSync(runDir, { recursive: true, force: true });
});

/** 一个假的 Agent 服务：任务创建后一直是 queued，直到 startsAt 说它该开始了 */
async function fakeService(startsAfterMs: (index: number) => number) {
  const runs: { at: number; cancelled: boolean }[] = [];
  const server = createServer((request, response) => {
    const [, id, action] = /^\/v1\/runs(?:\/run_a+(\d+))?(?:\/(\w+))?/.exec(request.url!) ?? [];
    if (id === undefined) runs.push({ at: Date.now(), cancelled: false });
    const index = id === undefined ? runs.length - 1 : Number(id);
    const run = runs[index]!;
    if (action === 'cancel') run.cancelled = true;
    const started = Date.now() - run.at >= startsAfterMs(index);
    const time = '2026-01-01T00:00:00.000Z';
    response.writeHead(id === undefined ? 201 : 200, { 'Content-Type': 'application/json' });
    response.end(
      JSON.stringify({
        run: {
          ...{ id: `run_${'a'.repeat(15)}${index}`, session_id: `ses_${'a'.repeat(16)}` },
          status: run.cancelled ? 'cancelled' : started ? 'running' : 'queued',
          ...{ input: 'x', output: null, error: null, last_seq: 0, steps: 0 },
          ...{ created_at: time, updated_at: time, ended_at: null },
        },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const crash = new CrashWatch({
    ...{ what: '服务', exited: new Promise(() => {}), current: () => undefined },
    ...{ stderr: () => '', output: () => '' },
  });
  return { api: new Api(baseUrl, 'key', crash), baseUrl, runs, close: () => server.close() };
}

/** 等一个任务开始执行，返回用时；卡住时返回说明 */
async function waitForStart(api: Api): Promise<{ ms: number; reason?: string }> {
  const at = Date.now();
  const { id } = await api.createRun('x');
  try {
    await api.waitForRun(id, (run) => run.status === 'running');
    return { ms: Date.now() - at };
  } catch (error) {
    return { ms: Date.now() - at, reason: (error as Error).message };
  }
}

describe('任务一直停在 queued 的实例', () => {
  it('等满一次 5 秒、再确认一条以后，后面的用例很快判完，说明都一样', async () => {
    const service = await fakeService(() => Infinity);
    try {
      const waits = [];
      for (let index = 0; index < 5; index += 1) {
        waits.push(await waitForStart(service.api));
        await cancelCreatedRuns(service.baseUrl);
      }
      expect(waits[0]!.ms).toBeGreaterThanOrEqual(5000);
      expect(waits[1]!.ms).toBeGreaterThanOrEqual(1000);
      for (const { ms } of waits.slice(2)) expect(ms).toBeLessThan(1000);
      expect(new Set(waits.map(({ reason }) => reason)).size).toBe(1);
      expect(waits[0]!.reason).toContain('创建后 5 秒内开始执行');
      // 第一条留着不取消：它离开 queued 才说明执行器恢复了
      expect(service.runs.map(({ cancelled }) => cancelled)).toEqual([
        ...[false, true, true],
        ...[true, true],
      ]);
    } finally {
      service.close();
    }
  }, 20_000);

  it('只弄丢了一个任务的实现：后面开始得慢一些的任务照样能过', async () => {
    // 第一个永远不执行，第二个 0.6 秒后执行，再后面的 3 秒后执行：都没有超过规格的 5 秒
    const service = await fakeService((index) => [Infinity, 600, 3000, 3000][index]!);
    try {
      expect((await waitForStart(service.api)).reason).toBeDefined();
      for (let index = 0; index < 3; index += 1) {
        expect((await waitForStart(service.api)).reason).toBeUndefined();
      }
    } finally {
      service.close();
    }
  }, 30_000);
});

describe('事件序号不对时的说明', () => {
  const check = (seqs: number[], first?: number) => {
    try {
      expectContiguous(
        seqs.map((seq) => ({ seq })),
        first,
      );
      return undefined;
    } catch (error) {
      return (error as Error).message;
    }
  };

  it.each([
    [[1, 2, 3, 5], '第 4 个事件的序号是 4', '3 后面收到的是 5，缺了 4'],
    [[1, 2, 6], '第 3 个事件的序号是 3', '2 后面收到的是 6，缺了 3 到 5'],
    [[1, 2, 2], '第 3 个事件的序号是 3', '2 后面收到的是 2，这个序号前面已经收到过'],
    [[1, 3, 2], '第 2 个事件的序号是 2', '1 后面收到的是 3，2 到第 3 个才收到，顺序乱了'],
    [[2, 3], '第 1 个事件的序号是 1', '第一个事件的序号是 2，缺了 1'],
  ])('%j', (seqs, expected, actual) => {
    expect(check(seqs)).toBe(
      `事件的序号应从 1 开始，每个加 1，不缺、不重、不乱序\n期望：${expected}\n实际：${actual}`,
    );
  });

  it('连续时不报错', () => {
    expect(check([1, 2, 3])).toBeUndefined();
    expect(check([4, 5], 4)).toBeUndefined();
  });
});
