import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargoCases, parseCargoReport, type CargoReport } from '../src/reporters/cargo.ts';

const stage = resolve('临时 练习');
const target = resolve('练习 示例');
const artifact = {
  reason: 'compiler-artifact',
  manifest_path: resolve(stage, 'Cargo.toml'),
  target: { name: 'grade', src_path: resolve(stage, 'tests/grade.rs'), kind: ['test'] },
  profile: { test: true },
  executable: resolve('target/grade'),
  fresh: false,
};
const finished = { reason: 'build-finished', success: true };

function report(stdout: string, code = 0): CargoReport {
  return {
    stage,
    target,
    cases: { should_add: '第 1 步 加法：合计正确', should_round: '第 2 步 舍入：去掉小数' },
    code,
    stdout: `${JSON.stringify(artifact)}\n${JSON.stringify(finished)}\n${stdout}`,
  };
}

const completed = [
  'running 2 tests',
  'test should_round ... ok',
  'test should_add ... ok',
  '',
  'test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
].join('\n');

describe('Cargo 判题报告', () => {
  it('按 cases.json 的顺序列出要求，并接受实战课更多的用例', () => {
    const cases = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`case_${index}`, `要求 ${index + 1}`]),
    );
    const payload = report(
      [
        'running 12 tests',
        ...Object.keys(cases)
          .reverse()
          .map((id) => `test ${id} ... ok`),
        'test result: ok. 12 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
      ].join('\r\n'),
    );
    payload.cases = parseCargoCases(JSON.stringify(cases));
    expect(parseCargoReport(payload)).toEqual(
      Object.values(cases).map((name) => ({ name, passed: true })),
    );
  });

  it.each(['{}', '{"bad-key":"要求"}', '{"one":"  "}', '{"one":"重复","two":"重复"}'])(
    '拒绝无效 cases.json（%s）',
    (json) => expect(() => parseCargoCases(json)).toThrow('tests/cases.json'),
  );

  it('拆出 panic 的三段中文和原始堆栈，保留多行期望值和实际值', () => {
    const payload = [
      'running 2 tests',
      'test should_add ... FAILED',
      'test should_round ... ok',
      '',
      'failures:',
      '',
      '---- should_add stdout ----',
      "thread 'should_add' (123) panicked at tests/grade.rs:4:9:",
      '合计不对',
      '期望：',
      '  一项',
      '  两项',
      '实际：',
      '  一项',
      '  三项',
      'stack backtrace:',
      '   0: grade::should_add',
      '',
      'failures:',
      '    should_add',
      '',
      'test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
    ].join('\n');
    const results = parseCargoReport(report(payload, 101));
    expect(results[0]).toMatchObject({
      name: '第 1 步 加法：合计正确',
      passed: false,
      message: '合计不对',
      expected: '  一项\n  两项',
      actual: '  一项\n  三项',
    });
    expect(results[0]?.stack).toContain('stack backtrace:');
    expect(results[1]).toEqual({ name: '第 2 步 舍入：去掉小数', passed: true });
  });

  it('保留三段提示中的空实际值', () => {
    const payload = [
      'running 2 tests',
      'test should_add ... FAILED',
      'test should_round ... ok',
      '',
      'failures:',
      '',
      '---- should_add stdout ----',
      "thread 'should_add' (42) panicked at tests/grade.rs:10:9:",
      '问候语丢了名字',
      '期望：你好，小明',
      '实际：',
      'stack backtrace:',
      '   0: grade::should_add',
      '',
      'failures:',
      '    should_add',
      '',
      'test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s',
    ].join('\n');
    expect(parseCargoReport(report(payload, 101))[0]).toMatchObject({
      message: '问候语丢了名字',
      expected: '你好，小明',
      actual: '',
    });
  });

  it('私有项错误从判题导入位置追溯到练习的定义，忽略副本外的附注', () => {
    const payload = report('', 101);
    const span = {
      file_name: 'tests/grade.rs',
      line_start: 2,
      column_start: 63,
      is_primary: true,
      label: null,
    };
    const diagnostic = {
      reason: 'compiler-message',
      message: {
        level: 'error',
        code: { code: 'E0603' },
        message: 'function is private',
        rendered: null,
        spans: [span],
        children: [
          {
            level: 'note',
            spans: [
              { ...span, file_name: '../src/lib.rs' },
              { ...span, file_name: 'src/lib.rs', line_start: 21, column_start: 1 },
            ],
          },
        ],
      },
    };
    payload.stdout = [diagnostic, { ...finished, success: false }]
      .map((value) => JSON.stringify(value))
      .join('\n');
    expect(parseCargoReport(payload)[0]).toMatchObject({
      loadFailed: true,
      actual: `${resolve(target, 'src/lib.rs')}:21:1\nE0603 function is private`,
    });
    payload.stdout = payload.stdout.replace('"src/lib.rs"', '"tests/grade.rs"');
    expect(() => parseCargoReport(payload)).toThrow('编译判题代码失败');
  });

  it('判题捕获学员 panic 后再次报错时，显示课程提示，保留两段原文供详细查看', () => {
    const payload = [
      'running 2 tests',
      'test should_add ... FAILED',
      'test should_round ... ok',
      '',
      'failures:',
      '',
      '---- should_add stdout ----',
      "thread 'should_add' (42) panicked at src/lib.rs:20:48:",
      'called unwrap on an Err value',
      'stack backtrace:',
      '   0: example::parse',
      '',
      "thread 'should_add' (42) panicked at tests/grade.rs:10:9:",
      '解析金额时出错',
      '期望：跳过非数字行',
      '实际：运行中发生 panic',
      'stack backtrace:',
      '   0: grade::should_add',
      '',
      'failures:',
      '    should_add',
      '',
      'test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s',
    ].join('\n');
    const [result] = parseCargoReport(report(payload, 101));
    expect(result).toMatchObject({
      message: '解析金额时出错',
      expected: '跳过非数字行',
      actual: '运行中发生 panic',
    });
    expect(result?.stack).toContain('src/lib.rs:20:48');
    expect(result?.stack).toContain('tests/grade.rs:10:9');
  });

  it.each([
    completed.replace('should_add ... ok', 'different ... ok'),
    completed.replace('should_add ... ok', 'should_round ... ok'),
    completed.replace('test should_add ... ok\n', ''),
    completed
      .replace('should_add ... ok', 'should_add ... ignored')
      .replace('0 ignored', '1 ignored'),
    completed.replace(/^test result:.*$/m, ''),
    completed.replace('running 2 tests', 'running 0 tests'),
    completed.replace('0 filtered out', '1 filtered out'),
    [completed, completed].join('\n\n'),
  ])('拒绝用例清单不吻合或没有完整结果的输出', (payload) => {
    expect(() => parseCargoReport(report(payload))).toThrow(/cases\.json/);
  });

  it('整体编译成功但测试中途退出时，仍按测试未完成处理', () => {
    const payload = report('running 2 tests\ntest should_add ... ok', 0);
    expect(() => parseCargoReport(payload)).toThrow('Cargo 没有完整执行 cases.json');
  });

  it('拒绝清单指定用自定义入口替代原生 grade.rs', () => {
    const payload = report(completed);
    payload.stdout = payload.stdout.replace(
      JSON.stringify(artifact),
      JSON.stringify({ ...artifact, profile: { test: false } }),
    );
    expect(() => parseCargoReport(payload)).toThrow('未编译出 tests/grade.rs 的原生测试入口');
  });

  it('拒绝复用旧的判题程序', () => {
    const payload = report(completed);
    payload.stdout = payload.stdout.replace('"fresh":false', '"fresh":true');
    expect(() => parseCargoReport(payload)).toThrow('复用了旧判题程序');
  });

  it.each([
    ['src/lib.rs', 'lib', false, 27, 8, 'expected String, found i32'],
    ['src/main.rs', 'bin', true, 32, 23, 'expected bool, found u32'],
    ['src/main.rs', 'bin', true, 13, 23, 'expected u32, found &str'],
  ])('定位 %s 的编译错误并标记要求未经验证', (file, kind, gradeBuilt, line, column, label) => {
    const payload = report('', 101);
    const diagnostic = {
      reason: 'compiler-message',
      manifest_path: resolve(stage, 'Cargo.toml'),
      target: { kind: [kind], src_path: resolve(stage, file) },
      message: {
        level: 'error',
        message: 'mismatched types',
        code: { code: 'E0308' },
        rendered: 'error[E0308]: mismatched types',
        spans: [
          {
            file_name: file,
            line_start: line,
            column_start: column,
            is_primary: true,
            label,
          },
        ],
      },
    };
    payload.stdout = [
      ...(gradeBuilt ? [artifact] : []),
      diagnostic,
      { ...finished, success: false },
    ]
      .map((message) => JSON.stringify(message))
      .join('\n');
    const [load, ...requirements] = parseCargoReport(payload);
    expect(load).toMatchObject({
      loadFailed: true,
      actual: `${resolve(target, file)}:${line}:${column}\nE0308 mismatched types\n${label}`,
      stack: 'error[E0308]: mismatched types',
    });
    expect(load?.message).toContain('练习代码没有通过编译');
    expect(load?.expected).toContain('能够编译');
    expect(requirements).toEqual(
      Object.values(payload.cases).map((name) => ({
        name,
        passed: false,
        skipped: true,
      })),
    );

    payload.stdout = payload.stdout.replace(JSON.stringify(file), JSON.stringify('tests/grade.rs'));
    expect(() => parseCargoReport(payload)).toThrow('编译判题代码失败');
  });
});
