import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeCase } from '../src/go-output.ts';
import { collectResults } from '../src/java-output.ts';
import { isPassed, printJudgeOutcome } from '../src/judge.ts';
import type { CaseResult } from '../src/reporters/index.ts';
import { junitAdapter, parseJUnitXml } from '../src/reporters/junit.ts';
import { captureOutput } from './helpers.ts';

function print(results: CaseResult[]): string {
  const out = captureOutput();
  printJudgeOutcome({ kind: 'completed', results, commandExitCode: 0, output: '' }, out, {
    verbose: false,
    retryCommand: 'x',
  });
  return out.text();
}

const REASON = 'Windows 没有 SIGTERM';
const skipped: CaseResult = { name: '收到 SIGTERM 后退出', passed: true, unsupported: REASON };

describe('这个系统上不检查的要求', () => {
  it('单独列出并写明原因，满分按实际检查的条数算', () => {
    const shown = print([{ name: '要求一', passed: true }, skipped]);
    expect(shown).toContain('这个系统上不检查的要求（1 条）：');
    expect(shown).toContain('收到 SIGTERM 后退出');
    expect(shown).toContain(REASON);
    expect(shown).toContain('检查了的 1 条要求都满足了，另有 1 条这个系统上不检查。');
    expect(shown).not.toContain('没满足');
  });

  it('一条都没有检查时不算通过', () => {
    expect(
      isPassed({ kind: 'completed', results: [skipped], commandExitCode: 0, output: '' }),
    ).toBe(false);
    expect(print([skipped])).toContain('这节课的要求在这个系统上都不检查，说不出你的代码对不对。');
  });

  it('有没满足的要求时，条数里也不算它', () => {
    const shown = print([
      { name: '要求一', passed: true },
      { name: '要求二', passed: false, message: '不对' },
      skipped,
    ]);
    expect(shown).toContain('2 条要求中 1 条满足，1 条没满足');
  });

  it('课程的脚本写 JSON 报告、reporter 是 junit：没有检验的条目不算满足', () => {
    const root = mkdtempSync(join(tmpdir(), '判题 JSON-'));
    try {
      const report = join(root, 'report.json');
      const results = [
        { name: '要求一', passed: true },
        { name: '要求二', passed: true, unchecked: true },
      ];
      writeFileSync(report, JSON.stringify({ results }));
      const shown = print(junitAdapter.read(report));
      expect(shown).toContain('没有检验的要求（1 条）');
      expect(shown).toContain('检验了的都满足：2 条要求中 1 条满足，1 条没有检验。');
      expect(shown).not.toContain('全部');

      const unchecked = { what: '竞态检测', reason: '没有 C 编译器' };
      writeFileSync(report, JSON.stringify({ results, unchecked, notes: ['锁被复制了'] }));
      expect(junitAdapter.unchecked?.(report)).toEqual(unchecked);
      expect(junitAdapter.notes?.(report)).toEqual(['锁被复制了']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('Vitest：用 unsupportedWhen 跳过的用例；只写 skip 的仍算没有结论', () => {
    const root = mkdtempSync(join(tmpdir(), '判题 跳过-'));
    try {
      const helper = new URL('../../lesson-kit/src/unsupported/index.ts', import.meta.url);
      writeFileSync(
        join(root, 'a.test.ts'),
        `import { unsupportedWhen } from ${JSON.stringify(helper.href)};
unsupportedWhen(it, true, ${JSON.stringify(REASON)})('甲', () => { throw new Error('不该运行'); });
unsupportedWhen(it, false, '')('乙', () => {});
it.skip('丙', () => {});`,
      );
      spawnSync(process.execPath, [
        fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url)),
        ...['run', '--root', root, '--globals', '--reporter=junit'],
        `--outputFile=${join(root, 'report.xml')}`,
      ]);
      expect(parseJUnitXml(readFileSync(join(root, 'report.xml'), 'utf8'))).toEqual([
        { name: '甲', passed: true, unsupported: REASON },
        { name: '乙', passed: true },
        { name: '丙', passed: false, skipped: true },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it('pytest：skip 的原因以「这个系统上不检查：」开头', () => {
    const [result] = parseJUnitXml(
      `<testsuite><testcase name="甲"><skipped type="pytest.skip" message="这个系统上不检查：${REASON}">a.py:3: x</skipped></testcase></testsuite>`,
    );
    expect(result).toEqual({ name: '甲', passed: true, unsupported: REASON });
  });

  it('Go：t.Skip 的原因', () => {
    const run = {
      test: 'TestStop',
      code: 0,
      signal: null,
      killed: false,
      timeoutMs: 1000,
      output: `=== RUN   TestStop\n    grade_test.go:9: 这个系统上不检查：${REASON}\n--- SKIP: TestStop (0.00s)\nPASS\n`,
    };
    const source = { root: '/x', files: [] } as never;
    expect(describeCase('甲', run, source, [])).toEqual({
      name: '甲',
      passed: true,
      unsupported: REASON,
    });
  });

  it('Java：@DisabledOnOs、Assumptions 的原因', () => {
    const { results } = collectResults([
      { type: 'skip', key: 'G#a', message: `这个系统上不检查：${REASON}` },
      { type: 'skip', key: 'G#b', message: '以后再说' },
    ]);
    expect(results.get('G#a')).toEqual({ passed: true, unsupported: REASON });
    expect(results.get('G#b')).toEqual({ passed: false, skipped: true });
  });
});
