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
    '把同包判题测试复制到模块根目录后运行并写出报告',
    () => {
      const runDir = mkdtempSync(join(tmpdir(), 'mll-go-runner-'));
      const target = join(runDir, 'target');
      const tests = join(runDir, 'tests');
      const reportPath = join(runDir, 'report.json');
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
          'package main\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) { if Add(1, 2) != 3 { t.Fatal("加法错误") } }\n',
        );

        const result = spawnSync(
          process.execPath,
          [join(lessonCliRoot, 'src/go.ts'), target, tests, reportPath],
          {
            cwd: lessonCliRoot,
            encoding: 'utf8',
          },
        );

        expect(result.status, result.stderr).toBe(0);
        const savedReport: unknown = JSON.parse(readFileSync(reportPath, 'utf8'));
        expect(parseGoReport(savedReport as GoReport)).toEqual([
          { name: '加法正确', passed: true },
        ]);
      } finally {
        rmSync(runDir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
