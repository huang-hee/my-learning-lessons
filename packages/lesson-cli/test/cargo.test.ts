import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCargoCases, parseCargoReport, type CargoReport } from '../src/reporters/cargo.ts';
import { splitLog, type CaseRun } from '../src/cargo-log.ts';
import { JudgeEnvironmentError } from '../src/reporters/types.ts';
import { runJudgeScript } from './judge-fixture.ts';
import { checkTool } from '../src/toolchain.ts';

const stage = resolve('临时 练习');
// 仓库里的目录按仓库根目录起算显示，和 workspace/8.2 一样
const target = resolve(import.meta.dirname, '../../..', '练习 示例');
const artifact = {
  reason: 'compiler-artifact',
  manifest_path: resolve(stage, 'Cargo.toml'),
  target: { name: 'grade', src_path: resolve(stage, 'tests/grade.rs'), kind: ['test'] },
  profile: { test: true },
  executable: resolve('target/grade'),
  fresh: false,
};
const finished = { reason: 'build-finished', success: true };

/** 把判题程序的原始输出切成逐条的记录，和 cargo-runner.ts 一样 */
function report(text: string, code = 0, ending: Partial<CaseRun> = {}): CargoReport {
  const ids = ['should_add', 'should_round'];
  const cases = splitLog(text, ids).map(({ status, ...item }): CaseRun =>
    status === undefined
      ? { ...item, status: 'stopped', code: null, signal: null, elapsedMs: 5000, ...ending }
      : { ...item, status },
  );
  return {
    stage,
    target,
    cases: { should_add: '第 1 步 加法：合计正确', should_round: '第 2 步 舍入：去掉小数' },
    code,
    stdout: `${JSON.stringify(artifact)}\n${JSON.stringify(finished)}\n`,
    ...(text === '' ? {} : { run: { listed: ids, cases } }),
  };
}

const END =
  '\ntest result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s\n';
const STACK =
  'stack backtrace:\n   0: core::panicking::panic\n             at /rustc/48a2/library/core/src/panicking.rs:1:5';
const inTests = 'stack backtrace:\n   0: grade::should_add\n             at ./tests/grade.rs:4:9';

/** 第一条用例运行期间输出 body，另一条通过 */
function log(body: string): string {
  return `\nrunning 2 tests\ntest should_add ... ${body}FAILED\ntest should_round ... ok\n\nfailures:\n\nfailures:\n    should_add\n${END}`;
}

describe('Cargo 判题报告', () => {
  it('按 cases.json 的顺序列出要求，并接受实战课更多的用例', () => {
    const cases = Object.fromEntries(
      Array.from({ length: 12 }, (_, index) => [`case_${index}`, `要求 ${index + 1}`]),
    );
    const ids = Object.keys(cases).reverse();
    const text = `\r\nrunning 12 tests\r\n${ids.map((id) => `test ${id} ... ok\r\n`).join('')}\r\ntest result: ok. 12 passed; 0 failed\r\n`;
    const payload = report('x');
    payload.cases = parseCargoCases(JSON.stringify(cases));
    payload.run = { listed: ids, cases: splitLog(text, ids) as CaseRun[] };
    expect(parseCargoReport(payload)).toEqual(
      Object.values(cases).map((name) => ({ name, passed: true })),
    );
  });

  it.each(['{}', '{"bad-key":"要求"}', '{"one":"  "}', '{"one":"重复","two":"重复"}'])(
    '拒绝无效 cases.json（%s）',
    (json) => expect(() => parseCargoCases(json)).toThrow('tests/cases.json'),
  );

  it('拆出 panic 的三段中文和原始堆栈，保留多行期望值和实际值', () => {
    const reason = '合计不对\n期望：\n  一项\n  两项\n实际：\n  一项\n  三项';
    const text = log(
      `\nthread 'should_add' (123) panicked at tests/grade.rs:4:9:\n${reason}\n${inTests}\n`,
    );
    const results = parseCargoReport(report(text, 101));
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
    const text = log(
      `\nthread 'should_add' (42) panicked at tests/grade.rs:10:9:\n问候语丢了名字\n期望：你好，小明\n实际：\n${inTests}\n`,
    );
    expect(parseCargoReport(report(text, 101))[0]).toMatchObject({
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
      actual: expect.stringMatching(
        /^练习 示例\/src\/lib\.rs:21:1\n.*判题代码.*\n\nE0603 function is private$/,
      ) as string,
    });
    payload.stdout = payload.stdout.replace('"src/lib.rs"', '"tests/grade.rs"');
    expect(parseCargoReport(payload)[0]).toMatchObject({
      loadFailed: true,
      message: expect.stringContaining('判题照要求来用时编译不过') as string,
      actual: expect.stringContaining('tests/grade.rs:2:63。不用改它') as string,
    });
  });

  const crashed = `\nthread 'worker' (43) panicked at src/lib.rs:20:48:\ncalled \`Option::unwrap()\` on a \`None\` value\n${STACK}\n`;

  it('练习代码 panic 过，判题又报了自己的说明：位置和原文接在后面，不管在哪条线程', () => {
    const text = log(
      `${crashed}\nthread 'should_add' (42) panicked at tests/grade.rs:10:9:\n解析金额时出错\n期望：跳过非数字行\n实际：没有结果\n${inTests}\n`,
    );
    const [result] = parseCargoReport(report(text, 101));
    expect(result).toMatchObject({
      message: '解析金额时出错',
      expected: '跳过非数字行',
      actual:
        '没有结果\n运行中练习代码 panic 过：\n练习 示例/src/lib.rs:20:48\ncalled `Option::unwrap()` on a `None` value',
    });
    expect(result?.stack).toContain('tests/grade.rs:10:9');
  });

  it('判题自己记下了 panic 的位置时不重复', () => {
    const text = log(
      `${crashed}\nthread 'should_add' (42) panicked at tests/grade.rs:10:9:\n解析时出错\n期望：1\n实际：panic 了 src/lib.rs:20:48\n${inTests}\n`,
    );
    expect(parseCargoReport(report(text, 101))[0]?.actual).toBe('panic 了 src/lib.rs:20:48');
  });

  it('判题没有接住练习代码的 panic：给位置、原文和中文说明', () => {
    expect(parseCargoReport(report(log(crashed), 101))[0]).toMatchObject({
      message: '代码运行时 panic 了：对 None 调用了 unwrap',
      actual: '练习 示例/src/lib.rs:20:48\ncalled `Option::unwrap()` on a `None` value',
    });
  });

  it('panic 报在标准库里时，从调用栈找到练习代码的那一行', () => {
    const text = log(
      `\nthread 'should_add' (42) panicked at /rustc/48a2/library/core/src/slice/mod.rs:9:9:\ncopy_from_slice: 长度不一样\nstack backtrace:\n   0: core::slice::copy\n             at /rustc/48a2/library/core/src/slice/mod.rs:9:9\n   1: lab::fill\n             at ./src/lib.rs:3:66\n`,
    );
    expect(parseCargoReport(report(text, 101))[0]?.actual).toMatch(
      /^练习 示例\/src\/lib\.rs:3:66\n/,
    );
  });

  it('判题说明里引用了练习程序自己的 panic 和调用栈：不从那里截断', () => {
    const quoted = `thread 'main' (7) panicked at exercises/08_trim.rs:2:61:\n对 None 解包\n${STACK}`;
    const text = log(
      `\nthread 'should_add' (42) panicked at tests/grade.rs:10:9:\n练习程序运行失败\n期望：打印结果\n实际：exit status: 101\n${quoted}\n${inTests}\n`,
    );
    const [result] = parseCargoReport(report(text, 101));
    expect(result?.message).toBe('练习程序运行失败');
    expect(result?.actual).toContain('exercises/08_trim.rs:2:61');
  });

  it.each<[string, Partial<CaseRun>, string, string]>([
    ['', { stopped: 'timeout' }, '运行了 5 秒还没结束', '没有结束'],
    ['', { stopped: 'memory' }, '用的内存太多', '2 GB'],
    ['x\n', { stopped: 'output' }, '输出停不下来', 'x'],
    [
      "\nthread 'a' (1) has overflowed its stack\n",
      { signal: 'SIGABRT' },
      '递归没有停下来',
      'stack overflow',
    ],
    [
      `${crashed}\nthread 'a' (1) panicked at /rustc/48a2/library/core/src/panicking.rs:225:5:\npanic in a function that cannot unwind\n${STACK}\n`,
      { signal: 'SIGABRT' },
      'extern "C"',
      'src/lib.rs:20:48',
    ],
    [
      'memory allocation of 99999999999999 bytes failed\n',
      { signal: 'SIGABRT' },
      '一次申请的内存太大',
      '99999999999999',
    ],
    ['', { signal: 'SIGSEGV' }, '进程崩溃了（SIGSEGV）', '没有留下说明'],
    ['', { code: 3 }, '退出码 3', '没有留下说明'],
  ])('进程中途没了：%j %j', (body, ending, message, actual) => {
    const text = `\nrunning 2 tests\ntest should_round ... ok\ntest should_add ... ${body}`;
    const [stopped, passed] = parseCargoReport(report(text, 101, ending));
    expect(stopped?.message).toContain(message);
    expect(stopped?.actual).toContain(actual);
    expect(stopped?.skipped).toBeUndefined();
    expect(passed?.passed).toBe(true);
  });

  it('被系统强制结束、没有轮到的：说不出对不对', () => {
    const killed = report('\ntest should_round ... ok\ntest should_add ... ', 101, {
      signal: 'SIGKILL',
    });
    expect(parseCargoReport(killed)[0]).toMatchObject({ skipped: true });
    const early = report('\ntest should_round ... ok\n\ntest result: ok. x\n', 101);
    expect(parseCargoReport(early)[0]).toMatchObject({
      skipped: true,
      message: expect.stringContaining('没有轮到') as string,
    });
  });

  it.each([
    [
      '服务返回响应头: Elapsed(())',
      '判题等到超时也没有等到服务返回响应头：代码可能卡住了，或者要等全部做完才返回',
    ],
    [
      'called `Result::unwrap()` on an `Err` value: Elapsed(())',
      '判题等到超时也没有等到你的代码给出结果：代码可能卡住了，或者要等全部做完才返回',
    ],
  ])('判题等练习的代码等到了超时：%s', (reason, message) => {
    const body = `\nthread 'should_add' (42) panicked at tests/grade.rs:10:9:\n${reason}\n${inTests}\n`;
    expect(parseCargoReport(report(log(body), 101))[0]).toMatchObject({
      message,
      expected: '在限时内等到',
      actual: `一直没有等到（${reason}）`,
    });
  });

  it('#[ignore] 写明这个系统上不检查的，单独标出来', () => {
    const text =
      '\nrunning 2 tests\ntest should_add ... ignored, 这个系统上不检查：Windows 没有 SIGTERM\ntest should_round ... ok\n\ntest result: ok. x\n';
    expect(parseCargoReport(report(text))[0]).toMatchObject({
      passed: true,
      unsupported: 'Windows 没有 SIGTERM',
    });
  });

  it('拒绝用例清单不吻合或标成忽略的判题', () => {
    const run = (listed: string[], status: CaseRun['status'] = 'ok') => ({
      ...report('x'),
      run: { listed, cases: listed.map((id) => ({ id, status, output: '' })) },
    });
    expect(() => parseCargoReport(run(['should_add', 'different']))).toThrow('多出用例 different');
    expect(() => parseCargoReport(run(['should_add']))).toThrow('缺少用例 should_round');
    expect(() => parseCargoReport(run(['should_add', 'should_round'], 'ignored'))).toThrow(
      'ignore',
    );
    expect(() => parseCargoReport(report(''))).toThrow('没有运行 cases.json');
  });

  it.each([
    [
      "error: failed to download from `https://static.crates.io/crates/x/1.0.0/download`\n\nCaused by:\n  [7] Couldn't connect to server",
    ],
    [
      'error: failed to get `serde` as a dependency of package `a`\n\nCaused by:\n  unable to update registry `crates-io`',
    ],
  ])('下载不了依赖是环境问题：%s', (stderr) => {
    const payload = {
      ...report('', 101),
      stdout: '',
      stderr: `warning: spurious network error (3 tries remaining)\n${stderr}`,
    };
    expect(() => parseCargoReport(payload)).toThrow(JudgeEnvironmentError);
    expect(() => parseCargoReport(payload)).toThrow(/cargo fetch --locked/);
    expect(() => parseCargoReport(payload)).not.toThrow(/spurious/);
  });

  it.each([
    [
      `error: cannot update the lock file ${stage}/Cargo.lock because --locked was passed`,
      'Cargo.lock 没有跟上',
    ],
    ['error: unclosed table, expected `]`\n --> Cargo.toml:1:9', 'Cargo.toml 写错了'],
    ['error: failed to select a version for the requirement `serde = "^99"`', '依赖解析不了'],
    ['error: no matching package named `serdee` found', '依赖解析不了'],
  ])('Cargo.toml 的问题要学习者改：%s', (stderr, message) => {
    const [load] = parseCargoReport({ ...report('', 101), stdout: '', stderr });
    expect(load).toMatchObject({ loadFailed: true });
    expect(load?.message).toContain(message);
  });

  it('拒绝清单指定用自定义入口替代原生 grade.rs', () => {
    const payload = report(
      '\ntest should_add ... ok\ntest should_round ... ok\n\ntest result: ok. x\n',
    );
    payload.stdout = payload.stdout.replace(
      JSON.stringify(artifact),
      JSON.stringify({ ...artifact, profile: { test: false } }),
    );
    expect(() => parseCargoReport(payload)).toThrow('未编译出 tests/grade.rs 的原生测试入口');
  });

  it('拒绝复用旧的判题程序', () => {
    const payload = report(
      '\ntest should_add ... ok\ntest should_round ... ok\n\ntest result: ok. x\n',
    );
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
        rendered: `error[E0308]: mismatched types\n  --> ${file}:${line}:${column}\n   |\n   | ^^^ ${label}\n\n`,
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
      actual: `练习 示例/${file}:${line}:${column}\n\nerror[E0308]: mismatched types\n  --> 练习 示例/${file}:${line}:${column}\n   |\n   | ^^^ ${label}`,
      stack: expect.stringContaining('error[E0308]: mismatched types') as string,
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
    expect(parseCargoReport(payload)[0]?.message).toContain('判题照要求来用时编译不过');
  });
});

/** 编译一段真实的代码，返回判题给学习者看的「实际」 */
function compile(...errors: string[]): string {
  const root = mkdtempSync(join(tmpdir(), '判题 测试-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/lib.rs'), errors.join('\n'));
    const { stderr } = spawnSync(
      'rustc',
      '--edition=2024 --crate-type=lib --emit=metadata --error-format=json -o out src/lib.rs'.split(
        ' ',
      ),
      { cwd: root, encoding: 'utf8' },
    );
    const messages = stderr
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) =>
        JSON.stringify({ reason: 'compiler-message', message: JSON.parse(line) as unknown }),
      );
    const payload = report('', 101);
    payload.stage = root;
    payload.stdout = [...messages, JSON.stringify({ ...finished, success: false })].join('\n');
    return parseCargoReport(payload)[0]?.actual ?? '';
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe.runIf(checkTool('rust').ok)('真实的判题程序', { timeout: 120_000 }, () => {
  const LOCK = 'version = 4\n\n[[package]]\nname = "lab"\nversion = "0.1.0"\n';
  const MANIFEST = '[package]\nname = "lab"\nversion = "0.1.0"\nedition = "2024"\n';
  const judgeCrate = (lib: string, cases: Record<string, string>, options: string[] = []) => {
    const { report: result, output } = runJudgeScript(
      'cargo.ts',
      { 'Cargo.toml': MANIFEST, 'Cargo.lock': LOCK, 'src/lib.rs': lib },
      {
        'cases.json': JSON.stringify(Object.fromEntries(Object.keys(cases).map((id) => [id, id]))),
        'grade.rs': Object.entries(cases)
          .map(([id, body]) => `#[test]\nfn ${id}() {\n${body}\n}\n`)
          .join('\n'),
      },
      options,
      { CARGO_BUILD_JOBS: '2' },
    );
    return { results: parseCargoReport(result as unknown as CargoReport), output };
  };

  it('一条让进程没了，记在它身上，其余的照常判', () => {
    const { results } = judgeCrate(
      `pub fn first(v: &[i32]) -> i32 { v[0] }
pub extern "C" fn boundary() -> i32 { first(&[]) }
pub fn background() { let _ = std::thread::spawn(|| first(&[])).join(); }
pub fn deep(n: u64) -> u64 { if n == u64::MAX { 0 } else { deep(n + 1) + std::hint::black_box(1) } }
pub fn stuck() { loop { std::thread::sleep(std::time::Duration::from_millis(20)); } }
`,
      {
        a_boundary: 'lab::boundary();',
        b_exit: 'print!("半行"); std::process::exit(4);',
        c_ok: 'print!("半行");',
        d_thread: 'lab::background(); panic!("没有结果\\n期望：1\\n实际：0");',
        e_deep: 'lab::deep(0);',
        f_stuck: 'lab::stuck();',
        g_temp:
          'let dir = std::env::temp_dir(); std::fs::write(dir.join("留下的"), "").unwrap(); assert!(dir.to_string_lossy().contains("cargo-"));',
      },
      ['--case-timeout', '2'],
    );
    expect(results.map(({ passed }) => passed)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
      true,
    ]);
    const [boundary, exit, , thread, deep, stuck] = results;
    expect(boundary?.message).toContain('extern "C"');
    expect(boundary?.actual).toContain('src/lib.rs:1:34\nindex out of bounds');
    expect(exit?.message).toContain('退出码 4');
    expect(thread?.actual).toContain('运行中练习代码 panic 过：\nsrc/lib.rs:1:34');
    expect(deep?.message).toContain('递归没有停下来');
    expect(stuck?.message).toContain('运行了 2 秒还没结束');
  });

  it('只有判题用到时才编译不过：指到练习里的定义', () => {
    const { results } = judgeCrate(
      '#[macro_export]\nmacro_rules! list {\n    () => { vec![] };\n}\npub fn two(a: i32, b: i32) -> i32 { a + b }\n',
      { a: 'let _ = lab::two(1);' },
    );
    expect(results[0]).toMatchObject({
      loadFailed: true,
      actual: expect.stringMatching(/^src\/lib\.rs:5:8\n下面写着 tests\//) as string,
    });
    const macro = judgeCrate('#[macro_export]\nmacro_rules! list {\n    () => { vec![] };\n}\n', {
      a: 'let _ = lab::list!();',
    });
    expect(macro.results[0]?.actual).toMatch(/^src\/lib\.rs:\d+:\d+\n下面写着 tests\//);
  });
});

describe.runIf(checkTool('rust').ok)('编译错误保留完整的诊断', { timeout: 60_000 }, () => {
  it.each<[string, string, string[]]>([
    [
      'E0382',
      'pub fn f(s: String) -> String { let t = s; println!("{t}"); s }',
      ['value moved here', 'value used here after move', 'help: consider cloning'],
    ],
    [
      'E0499',
      "pub fn f(s: &mut String) { let a = &mut *s; let b = &mut *s; a.push('x'); b.push('y'); }",
      [
        'first mutable borrow occurs here',
        'second mutable borrow occurs here',
        'first borrow later used here',
      ],
    ],
    [
      'E0502',
      'pub fn f(v: &mut Vec<i32>) { let a = &v[0]; v.push(1); println!("{a}"); }',
      [
        'immutable borrow occurs here',
        'mutable borrow occurs here',
        'immutable borrow later used here',
      ],
    ],
    [
      'E0505',
      'pub fn f(s: String) { let a = &s; drop(s); println!("{a}"); }',
      ['borrow of `s` occurs here', 'move out of `s` occurs here', 'borrow later used here'],
    ],
    [
      'E0506',
      'pub fn f() { let mut n = 1; let a = &n; n = 2; println!("{a}"); }',
      ['`n` is borrowed here', 'is assigned to here', 'borrow later used here'],
    ],
    [
      'E0515',
      "pub fn f() -> &'static str { let s = String::new(); s.as_str() }",
      ['returns a value referencing data owned by the current function', '`s` is borrowed here'],
    ],
    [
      'E0597',
      'pub fn f() { let a; { let s = String::new(); a = &s; } println!("{a}"); }',
      [
        'borrowed value does not live long enough',
        'dropped here while still borrowed',
        'borrow later used here',
      ],
    ],
    [
      'E0716',
      'pub fn f() { let a: &String = &String::new().to_owned(); let b = String::new().as_str(); println!("{a}{b}"); }',
      [
        'creates a temporary value which is freed while still in use',
        'temporary value is freed',
        'borrow later used here',
      ],
    ],
    [
      'E0106',
      'pub fn f(a: &str, b: &str) -> &str { a }',
      ['expected named lifetime parameter', 'help:'],
    ],
    [
      'E0373',
      'pub fn f(n: i32) { std::thread::spawn(|| println!("{n}")); }',
      ['may outlive borrowed value `n`', '`n` is borrowed here', 'help:', 'move'],
    ],
    [
      'E0521',
      'pub fn f(s: &str) { std::thread::spawn(move || println!("{s}")); }',
      [
        '`s` is a reference that is only valid in the function body',
        '`s` escapes the function body here',
      ],
    ],
  ])('%s 的每一处标注和 help、note 都在', (code, source, labels) => {
    const actual = compile(source);
    expect(actual).toMatch(/^练习 示例\/src\/lib\.rs:1:\d+\n/);
    expect(actual).toContain(`error[${code}]`);
    for (const label of labels) expect(actual).toContain(label);
    expect(actual).toContain('--> 练习 示例/src/lib.rs:1:');
    expect(actual).not.toMatch(/-->\s+src\//);
  });

  it('有几处错误时完整显示第一处，其余的列出位置', () => {
    const actual = compile(
      'pub fn f() -> i32 { "a" }',
      'pub fn g() -> i32 { "b" }',
      'pub fn h() -> i32 { "c" }',
    );
    expect(actual.match(/error\[E0308\]/g)).toHaveLength(1);
    expect(actual).toContain('另外 2 处错误，改完上面的再看：');
    expect(actual).toContain('练习 示例/src/lib.rs:2:21 E0308 mismatched types');
    expect(actual).toContain('练习 示例/src/lib.rs:3:21');
  });

  it('附注太长时收起后面的，主要的标注不收', () => {
    const impls = Array.from(
      { length: 30 },
      (_, index) => `pub struct S${index}; impl T for S${index} {}`,
    );
    const calls = [
      'pub trait T {}',
      ...impls,
      'pub fn need<X: T>(_: X) {}',
      'pub fn f() { need(1u8); }',
    ];
    const actual = compile(...calls);
    expect(actual).toContain('error[E0277]');
    expect(actual).toContain('is not implemented for `u8`');
    expect(actual.split('\n').length).toBeLessThanOrEqual(45);
  });
});
