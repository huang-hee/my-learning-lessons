import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { printJudgeOutcome } from '../src/judge.ts';
import { parseProgress, readProgress } from '../src/progress/index.ts';
import { PROGRESS_ENV, type ProgressEvent } from '../src/progress/write.ts';
import { captureOutput } from './helpers.ts';

const text = (events: ProgressEvent[]) =>
  events.map((event) => `${JSON.stringify(event)}\n`).join('');

function print(events: ProgressEvent[], now = 30_000): string {
  const out = captureOutput();
  printJudgeOutcome(
    { kind: 'timeout', timeoutMs: 30_000, output: '', progress: parseProgress(text(events), now) },
    out,
    { verbose: false, retryCommand: 'pnpm lesson test 1.1' },
  );
  return out.text();
}

const NAMES = ['要求一', '要求二', '要求三', '要求四'];
const PARTIAL: ProgressEvent[] = [
  { type: 'files', count: 1 },
  { type: 'list', names: NAMES },
  { type: 'case', name: '要求一', state: 'passed' },
  { type: 'case', name: '要求二', state: 'failed', message: '算错了\n期望：1\n实际：2' },
  { type: 'start', name: '要求三', at: 10_000 },
];

describe('判题超时后显示已经有的结果', () => {
  it('最前面说清卡在第几条，再列没满足、没有跑到、已满足的', () => {
    const shown = print(PARTIAL);
    expect(shown).toMatch(
      /^判题超过 30 秒还没结束，已强制结束。\n卡在第 3 条（一共 4 条）：要求三，等了 20 秒没有结果\n/,
    );
    expect(shown).toContain('没满足的要求（2 条）：\n  ✗ 要求二\n  ✗ 要求三');
    expect(shown).toContain('没有跑到的要求（1 条）：\n  ? 要求四');
    expect(shown).toContain('已满足的要求（1 条）：\n  ✓ 要求一');
    expect(shown).toContain('说明：算错了\n    期望：1\n    实际：2');
    expect(shown).toContain('4 条要求中 1 条满足，2 条没满足，1 条没有跑到。');
  });

  it('还在编译时说停在编译，不说代码有死循环', () => {
    const shown = print([{ type: 'phase', text: 'Maven 编译' }]);
    expect(shown).toContain('停在「Maven 编译」这一步，还没有开始判。');
    expect(shown).not.toContain('死循环');
  });

  it('最后一行没写完、有的测试文件还没开始，也能读', () => {
    const events: ProgressEvent[] = [{ type: 'files', count: 3 }, ...PARTIAL.slice(1)];
    const progress = parseProgress(`${text(events)}{"type":"ca`, 30_000);
    expect(progress.results).toHaveLength(4);
    expect(progress.unopenedFiles).toBe(2);
  });

  it('用例把测试进程整个卡住时，Vitest 的记录里仍有前面的结果和正在跑的那一条', async () => {
    const root = mkdtempSync(join(tmpdir(), '判题 进展-'));
    const record = join(root, 'progress.jsonl');
    // 线程停在这里，和同步的死循环一样发不出任何消息，但不占 CPU
    const block = 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);';
    writeFileSync(
      join(root, 'a.test.ts'),
      `it('要求一', () => {});
it('要求二', () => { throw new Error('算错了'); });
it('要求三', () => { ${block} });
it('要求四', () => {});`,
    );
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)),
        ...['run', '--root', root, '--globals'],
        `--reporter=${fileURLToPath(new URL('../src/progress/vitest-reporter.ts', import.meta.url))}`,
      ],
      {
        detached: process.platform !== 'win32',
        stdio: 'ignore',
        env: { ...process.env, [PROGRESS_ENV]: record },
      },
    );
    const kill = () => {
      try {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // 已经结束
      }
    };
    onTestFinished(() => {
      kill();
      rmSync(root, { recursive: true, force: true });
    });
    // 前两条也会有一小会儿正在跑，要等到卡住的那一条，不能看到有正在跑的就结束进程
    const reached = () => readProgress(record).stuck.some(({ name }) => name === '要求三');
    for (let tries = 0; tries < 200 && !reached(); tries += 1) await sleep(100);
    kill();
    const { results, stuck } = readProgress(record);
    expect(stuck).toMatchObject([{ name: '要求三', index: 3 }]);
    expect(results.map(({ passed, skipped }) => [passed, skipped ?? false])).toEqual([
      [true, false],
      [false, false],
      [false, false],
      [false, true],
    ]);
    expect(results[1]?.message).toContain('算错了');
    expect(readFileSync(record, 'utf8')).toContain('要求四');
  }, 40_000);
});
