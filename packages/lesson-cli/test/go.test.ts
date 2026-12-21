import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseGoCases, parseGoReport, type GoReport } from '../src/reporters/go.ts';

const goAvailable = spawnSync('go', ['version']).status === 0;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const lessonCliRoot = join(repoRoot, 'packages/lesson-cli');

function report(stdout: string, code = 0): GoReport {
  return {
    cases: { TestAdd: '加法正确', TestRejects: '拒绝非法输入' },
    code,
    stdout,
    target: '/tmp/go-target',
  };
}

describe('Go 判题报告', () => {
  it('按 cases.json 顺序解析 go test JSON 事件', () => {
    const output = [
      JSON.stringify({ Action: 'run', Test: 'TestRejects' }),
      JSON.stringify({ Action: 'fail', Test: 'TestRejects' }),
      JSON.stringify({ Action: 'run', Test: 'TestAdd' }),
      JSON.stringify({ Action: 'pass', Test: 'TestAdd' }),
    ].join('\n');
    expect(parseGoReport(report(output))).toEqual([
      { name: '加法正确', passed: true },
      {
        name: '拒绝非法输入',
        passed: false,
        message: 'Go 测试没有通过，请先修复这条要求。',
        expected: '拒绝非法输入',
        actual: '测试没有输出失败原因',
      },
    ]);
  });

  it('把编译失败标为测试文件加载失败并保留跳过要求', () => {
    const results = parseGoReport(report('go: syntax error', 1));
    expect(results[0]).toMatchObject({ loadFailed: true, passed: false });
    expect(results.slice(1)).toEqual([
      { name: '加法正确', passed: false, skipped: true },
      { name: '拒绝非法输入', passed: false, skipped: true },
    ]);
  });

  it('普通输出拆开中文说明和多行期望、实际，详细模式保留原始事件文本', () => {
    const output = [
      '=== RUN   TestRejects',
      '    grade_test.go:11: 开始检查',
      '    grade_test.go:12: 任务被重复领取',
      '        期望：',
      '          第一次领取',
      '          后续拒绝',
      '        实际：',
      '          两次都领取成功',
      '    grade_test.go:13: 清理测试数据',
      '--- FAIL: TestRejects (0.00s)',
    ];
    const stdout = [
      { Action: 'pass', Test: 'TestAdd' },
      ...output.map((line) => ({ Action: 'output', Test: 'TestRejects', Output: `${line}\n` })),
      { Action: 'fail', Test: 'TestRejects' },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n');
    expect(parseGoReport(report(stdout, 1))[1]).toEqual({
      name: '拒绝非法输入',
      passed: false,
      message: '任务被重复领取',
      expected: '  第一次领取\n  后续拒绝',
      actual: '  两次都领取成功',
      stack: output.join('\n'),
    });
  });

  it('没有三段式标签时，仅用简短失败说明作实际结果', () => {
    const output =
      '=== RUN   TestRejects\n    grade_test.go:12: 出队顺序有误\n--- FAIL: TestRejects (0.00s)';
    const stdout = [
      { Action: 'pass', Test: 'TestAdd' },
      { Action: 'output', Test: 'TestRejects', Output: output },
      { Action: 'fail', Test: 'TestRejects' },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n');
    expect(parseGoReport(report(stdout, 1))[1]).toMatchObject({
      passed: false,
      actual: '出队顺序有误',
      stack: output,
    });
  });

  it('只收到用例输出时视为未完成，收到 skip 时标记为跳过', () => {
    const stdout = [
      { Action: 'pass', Test: 'TestAdd' },
      { Action: 'output', Test: 'TestRejects', Output: '=== RUN   TestRejects\n' },
    ]
      .map((event) => JSON.stringify(event))
      .join('\n');
    expect(() => parseGoReport(report(stdout))).toThrow('没有完整执行');
    const skip = JSON.stringify({ Action: 'skip', Test: 'TestRejects' });
    expect(parseGoReport(report(`${stdout}\n${skip}`))[1]).toEqual({
      name: '拒绝非法输入',
      passed: false,
      skipped: true,
    });
  });

  it.each(['{}', '{"bad":"要求"}', '{"TestAdd":"重复","TestRejects":"重复"}'])(
    '%s 无效',
    (json) => {
      expect(() => parseGoCases(json)).toThrow('tests/cases.json');
    },
  );

  it('兼容课程使用的 Go 用例清单格式', () => {
    expect(
      parseGoCases(
        JSON.stringify([
          { name: 'TestAdd', description: '加法正确' },
          { goName: 'TestRejects', name: 'rejects', title: '拒绝非法输入' },
        ]),
      ),
    ).toEqual({ TestAdd: '加法正确', TestRejects: '拒绝非法输入' });
  });

  it.each([
    '[{"name":"TestAdd","description":"重复"},{"name":"TestAdd","description":"重复"}]',
    '[{"goName":"TestAdd","name":"add"}]',
  ])('拒绝无效 Go 用例清单（%s）', (json) => {
    expect(() => parseGoCases(json)).toThrow('tests/cases.json');
  });

  it.skipIf(!goAvailable)(
    '复用指定编译缓存，每次在临时副本中运行同包判题并写出报告',
    () => {
      const runDir = mkdtempSync(join(tmpdir(), 'mll-go-runner-'));
      const target = join(runDir, 'target');
      const tests = join(runDir, 'tests');
      const reportPath = join(runDir, 'report.json');
      const marker = join(runDir, 'runs');
      const cache = process.env.GOCACHE ?? join(runDir, 'cache');
      try {
        mkdirSync(target);
        mkdirSync(tests);
        writeFileSync(join(target, 'go.mod'), 'module example.com/go-runner-test\n\ngo 1.23\n');
        writeFileSync(
          join(target, 'main.go'),
          'package main\n\nfunc Add(a, b int) int { return a + b }\n',
        );
        writeFileSync(join(tests, 'cases.json'), '{"TestAdd":"加法正确"}');
        writeFileSync(
          join(tests, 'grade_test.go'),
          `package main

import (
	"os"
	"testing"
)

func TestAdd(t *testing.T) {
	if Add(1, 2) != 3 { t.Fatal("加法错误") }
	if err := os.WriteFile("scratch", nil, 0600); err != nil { t.Fatal(err) }
	f, err := os.OpenFile(os.Getenv("TEST_RUN_MARKER"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil { t.Fatal(err) }
	defer f.Close()
	if _, err := f.WriteString(os.Getenv("GOCACHE") + "\\n"); err != nil { t.Fatal(err) }
}
`,
        );

        for (let run = 0; run < 2; run += 1) {
          const result = spawnSync(
            process.execPath,
            [join(lessonCliRoot, 'src/go.ts'), target, tests, reportPath],
            {
              cwd: lessonCliRoot,
              env: { ...process.env, GOCACHE: cache, TEST_RUN_MARKER: marker },
              encoding: 'utf8',
            },
          );
          const savedReport = JSON.parse(readFileSync(reportPath, 'utf8')) as GoReport;
          expect(result.status, savedReport.stdout).toBe(0);
          expect(parseGoReport(savedReport)).toEqual([{ name: '加法正确', passed: true }]);
        }
        expect(readFileSync(marker, 'utf8')).toBe(`${cache}\n${cache}\n`);
        expect(() => readFileSync(join(target, 'scratch'))).toThrow('ENOENT');
      } finally {
        rmSync(runDir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
