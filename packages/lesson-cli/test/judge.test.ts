import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ExitCode } from '../src/exit-codes.ts';
import { judge, judgeExitCode, printJudgeOutcome, type JudgeOutcome } from '../src/judge.ts';
import { locateLesson } from '../src/lessons.ts';
import type { CaseResult } from '../src/reporters/index.ts';
import { parseJUnitXml } from '../src/reporters/junit.ts';
import { captureOutput, makeContext, makeRepo } from './helpers.ts';

const repos: { cleanup(): void }[] = [];
afterEach(() => {
  for (const repo of repos.splice(0)) repo.cleanup();
});

async function run(mode: string, timeoutMs?: number) {
  const repo = makeRepo();
  repos.push(repo);
  const ctx = makeContext(repo.root);
  const location = locateLesson(repo.root, ctx.curriculum, '1.7');
  writeFileSync(join(location.solutionDir, 'mode.txt'), mode);
  const outcome = await judge(location, {
    targetDir: location.solutionDir,
    env: process.env,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { outcome, location };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('judge', () => {
  it('全部通过时退出码为 0', async () => {
    const { outcome } = await run('pass');
    expect(outcome.kind).toBe('completed');
    expect(judgeExitCode(outcome)).toBe(ExitCode.ok);
  });

  it('有要求没满足时退出码为 1，并带出期望值与实际值', async () => {
    const { outcome } = await run('fail');
    expect(judgeExitCode(outcome)).toBe(ExitCode.failed);
    expect(outcome.kind === 'completed' && outcome.results[1]).toMatchObject({
      name: '要求二',
      passed: false,
      message: '说明文字',
      expected: '1',
      actual: '2',
    });
  });

  it('没写出报告时算环境问题，并保留测试工具的输出', async () => {
    const { outcome } = await run('crash');
    expect(outcome).toMatchObject({ kind: 'no-report' });
    expect(outcome.kind === 'no-report' && outcome.output).toContain('SyntaxError: boom');
    expect(judgeExitCode(outcome)).toBe(ExitCode.environment);
  });

  it('用例跑完、报告写好但进程不退出时，按报告的结果判，不算超时', async () => {
    const { outcome } = await run('linger', 1500);
    expect(outcome).toMatchObject({ kind: 'completed', lingered: true });
    expect(judgeExitCode(outcome)).toBe(ExitCode.ok);
    const out = captureOutput();
    printJudgeOutcome(outcome, out, { verbose: false, retryCommand: 'x' });
    expect(out.text()).toContain('测试进程到时间还没退出');
  }, 15_000);

  it('进程退出时输出量很大，最后一行报错也不会丢', async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { outcome } = await run('noisy-crash');
      expect(outcome.kind === 'no-report' && outcome.output).toContain('最后一行：关键报错');
    }
  }, 30_000);

  it('超过总时长时结束整棵进程树，退出码为 4', async () => {
    const { outcome, location } = await run('hang', 1500);
    expect(outcome.kind).toBe('timeout');
    expect(judgeExitCode(outcome)).toBe(ExitCode.timeout);
    const grandchild = Number(readFileSync(join(location.solutionDir, 'grandchild.pid'), 'utf8'));
    expect(isAlive(grandchild), '判题命令启动的孙进程也应该被结束').toBe(false);
  }, 15_000);
});

describe('printJudgeOutcome', () => {
  const outcome: JudgeOutcome = {
    kind: 'completed',
    commandExitCode: 1,
    output: '原始输出的最后一行',
    results: [
      { name: '通过的要求', passed: true },
      {
        name: '没通过的要求',
        passed: false,
        message: '说明',
        expected: '1',
        actual: '2',
        stack: 'at a.ts:1',
      },
    ],
  };

  it('先列没满足的要求，再列满足的，再给期望值与实际值；默认不显示堆栈', () => {
    const out = captureOutput();
    printJudgeOutcome(outcome, out, { verbose: false, retryCommand: 'pnpm lesson test 1.7' });
    const text = out.text();
    const order = [
      '没满足的要求（1 条）',
      '已满足的要求（1 条）',
      '没满足的原因',
      '期望：1',
      '实际：2',
      '改完再运行',
    ];
    const positions = order.map((part) => text.indexOf(part));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(text).not.toContain('at a.ts:1');
    expect(text).toContain('加 --verbose');
  });

  it('--verbose 时把堆栈和原始输出放在最后', () => {
    const out = captureOutput();
    printJudgeOutcome(outcome, out, { verbose: true, retryCommand: 'x' });
    const text = out.text();
    expect(text.indexOf('堆栈：')).toBeGreaterThan(text.indexOf('改完再运行'));
    expect(text.indexOf('原始输出的最后一行')).toBeGreaterThan(text.indexOf('at a.ts:1'));
  });

  it('多行的期望值和实际值另起一行整体右移，保留各行之间的相对缩进', () => {
    const out = captureOutput();
    const json = [
      '{',
      '  "body": {',
      '    "error": {',
      '      "code": "not_found",',
      '    },',
      '  },',
      '}',
    ];
    printJudgeOutcome(
      {
        kind: 'completed',
        commandExitCode: 1,
        output: '',
        results: [{ name: '要求', passed: false, expected: json.join('\n'), actual: '{}' }],
      },
      out,
      { verbose: false, retryCommand: 'x' },
    );
    const lines = out.lines;
    const start = lines.indexOf('    期望：');
    expect(lines.slice(start + 1, start + 1 + json.length)).toEqual(
      json.map((line) => `      ${line}`),
    );
    expect(lines).toContain('    实际：{}');
  });

  const completed = (results: CaseResult[]): JudgeOutcome => ({
    kind: 'completed',
    commandExitCode: 1,
    output: '',
    results,
  });

  it('用例名以「第 N 步」开头时按步显示：各步条数，只展开第一个没完成的步骤；末行格式不变', () => {
    const out = captureOutput();
    const stepped: CaseResult[] = [
      { name: '起始代码已提供：路由 > 健康检查', passed: true },
      { name: '第 1 步 存储：查询 > 查不到返回 404', passed: true },
      { name: '第 2 步 发起任务 > 返回 201', passed: false, message: '这个功能还没实现：第 2 步' },
      { name: '第 2 步 发起任务 > 校验输入', passed: true },
      { name: '第 3 步 事件流 > 推送事件', passed: false, message: '第 3 步的说明' },
    ];
    printJudgeOutcome(completed(stepped), out, { verbose: false, retryCommand: 'x' });
    const text = out.text();
    expect(text).toContain('✓ 第 1 步 存储：1 条要求中 1 条满足');
    expect(text).toContain('✗ 第 2 步 发起任务：2 条要求中 1 条满足');
    expect(text).toContain('先完成「第 2 步 发起任务」，这一步还有 1 条要求没满足');
    expect(text).toContain('这个功能还没实现：第 2 步');
    expect(text).not.toContain('第 3 步的说明');
    expect(text).toContain('5 条要求中 3 条满足，2 条没满足。');

    // --verbose 显示全部要求和说明
    const verbose = captureOutput();
    printJudgeOutcome(completed(stepped), verbose, { verbose: true, retryCommand: 'x' });
    expect(verbose.text()).toContain('第 3 步的说明');
  });

  it('同一个错误让 3 条以上要求没满足时，开头说明错误类型和位置，原因不再逐条重复', () => {
    const root = mkdtempSync(join(tmpdir(), 'judge-view-'));
    const target = join(root, 'workspace', '1.7');
    mkdirSync(join(target, 'src'), { recursive: true });
    writeFileSync(join(target, 'src', 'hook.ts'), '');
    try {
      const crashed = (name: string) => ({
        name,
        passed: false,
        message: 'undefinedThing is not defined',
        stack: `ReferenceError: undefinedThing is not defined\n ❯ useHook ${join(target, 'src', 'hook.ts')}:53:15`,
      });
      const out = captureOutput();
      printJudgeOutcome(
        completed([
          crashed('要求一'),
          crashed('要求二'),
          crashed('要求三'),
          { name: '要求四', passed: false, message: '另一个原因' },
        ]),
        out,
        {
          verbose: false,
          retryCommand: 'x',
          dirs: { lessonDir: root, targetDir: target, repoRoot: root },
        },
      );
      const text = out.text();
      expect(text).toContain('代码运行就出错了，先修好它：');
      expect(text).toContain('ReferenceError: undefinedThing is not defined');
      expect(text).toContain('位置：workspace/1.7/src/hook.ts 第 53 行');
      expect(text).toContain('有 3 条是因为它');
      expect(text.match(/undefinedThing is not defined/g)).toHaveLength(1);
      expect(text).toContain('另一个原因');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('3 条以上说明完全相同、但不是代码出错时，只显示一次并注明共有', () => {
    const same = (name: string) => ({
      name,
      passed: false,
      message: '同一个说明',
      expected: '1',
      actual: '2',
    });
    const out = captureOutput();
    printJudgeOutcome(completed([same('甲'), same('乙'), same('丙')]), out, {
      verbose: false,
      retryCommand: 'x',
    });
    expect(out.text()).toContain('上面 3 条要求的原因相同');
    expect(out.text().match(/同一个说明/g)).toHaveLength(1);
  });

  it('测试文件没能运行时：说明只显示一次、不计入要求数，被跳过的只给条数', () => {
    const notReady = (port: number) => ({
      name: `判题测试没能运行（tests/0${port % 10}.test.ts）`,
      passed: false,
      loadFailed: true,
      message: `被测服务没有就绪（端口 ${port}）`,
    });
    const out = captureOutput();
    printJudgeOutcome(
      completed([
        notReady(52001),
        notReady(52002),
        { name: '第 1 步 存储 > 甲', passed: false, skipped: true },
        { name: '第 1 步 存储 > 乙', passed: false, skipped: true },
        { name: '第 2 步 任务 > 丙', passed: false, message: '被测服务没有就绪（端口 52003）' },
      ]),
      out,
      { verbose: false, retryCommand: 'x' },
    );
    const text = out.text();
    expect(text.match(/被测服务没有就绪/g)).toHaveLength(1);
    expect(text).toContain('3 条要求都还没法验证');
    expect(text).not.toContain('第 1 步 存储 > 甲');
    expect(text).toContain('3 条要求中 0 条满足，3 条没满足。');
  });

  it('模块初始化的英文异常放在实际诊断里，仅详细输出显示堆栈', () => {
    const results = parseJUnitXml(`<testsuite>
      <testcase classname="tests/index.test.ts" name="tests/index.test.ts">
        <failure message="lesson module failed to initialize" type="Error">
Error: lesson module failed to initialize
 ❯ solution/src/index.ts:44:7
        </failure>
      </testcase>
    </testsuite>`);
    const loadFailure = { ...completed(results), output: '测试工具给出的原始输出' };
    const options = { verbose: false, retryCommand: 'pnpm lesson test 6.10' };
    const out = captureOutput();
    printJudgeOutcome(loadFailure, out, options);
    expect(out.lines).toEqual(
      expect.arrayContaining([
        '  说明：判题测试在加载或准备时失败，请根据实际错误检查相关代码或测试环境。',
        '  期望：判题测试能完成加载和准备，并开始运行',
        '  实际：Error: lesson module failed to initialize',
        '各条要求都还没法验证。',
      ]),
    );
    expect(out.text().match(/lesson module failed to initialize/g)).toHaveLength(1);
    expect(out.text()).not.toContain('solution/src/index.ts:44:7');
    expect(out.text()).not.toContain('测试工具给出的原始输出');
    expect(out.text()).not.toContain('没满足的要求');
    expect(judgeExitCode(loadFailure)).toBe(ExitCode.failed);

    const verbose = captureOutput();
    printJudgeOutcome(loadFailure, verbose, { ...options, verbose: true });
    expect(verbose.text()).toContain('堆栈：');
    expect(verbose.text()).toContain('solution/src/index.ts:44:7');
    expect(verbose.text()).toContain('测试工具给出的原始输出');
  });

  it('保留加载失败已有的说明、期望、实际和定位，只显示一次错误', () => {
    const root = tmpdir();
    const targetDir = join(root, 'load-failure-target');
    const error = 'ReferenceError: missingConfig is not defined';
    const out = captureOutput();
    printJudgeOutcome(
      completed([
        {
          name: '判题测试没能运行（tests/index.test.ts）',
          passed: false,
          loadFailed: true,
          message: '初始化连接配置失败',
          expected: '加载连接配置后开始判题',
          actual: error,
          stack: `${error}\n ❯ ${join(targetDir, 'index.ts')}:44:7`,
        },
      ]),
      out,
      { verbose: false, retryCommand: 'x', dirs: { lessonDir: root, targetDir, repoRoot: root } },
    );
    expect(out.lines).toEqual(
      expect.arrayContaining([
        '  说明：初始化连接配置失败',
        '  期望：加载连接配置后开始判题',
        `  实际：${error}`,
        '  位置：load-failure-target/index.ts 第 44 行',
      ]),
    );
    expect(out.text().match(/期望：/g)).toHaveLength(1);
    expect(out.text().match(/实际：/g)).toHaveLength(1);
    expect(out.text().match(/missingConfig is not defined/g)).toHaveLength(1);
  });

  it('测试文件加载失败但报告没有诊断时，仍然显示中文期望和实际', () => {
    const out = captureOutput();
    printJudgeOutcome(
      completed([
        { name: '判题测试没能运行（tests/index.test.ts）', passed: false, loadFailed: true },
      ]),
      out,
      { verbose: false, retryCommand: 'x' },
    );
    expect(out.lines).toEqual(
      expect.arrayContaining([
        '  说明：判题测试在加载或准备时失败，请根据实际错误检查相关代码或测试环境。',
        '  期望：判题测试能完成加载和准备，并开始运行',
        '  实际：测试工具没有提供错误说明',
      ]),
    );
  });

  it('超时时说明可能的原因', () => {
    const out = captureOutput();
    printJudgeOutcome({ kind: 'timeout', timeoutMs: 120_000, output: '' }, out, {
      verbose: false,
      retryCommand: 'x',
    });
    expect(out.text()).toContain('判题超过 120 秒还没结束');
  });
});
