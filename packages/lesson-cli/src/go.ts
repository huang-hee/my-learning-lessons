import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeCompileFailure, describeCopiedLocks, type GoSource } from './go-compile.ts';
import { describeCase, describeOwnTests, parseGoCases } from './go-output.ts';
import { ADD_BEFORE_GO, findLateAdds } from './go-race.ts';
import {
  copyTree,
  displayPrefix,
  listFiles,
  loadFailure,
  looksLikeNetworkFailure,
  parseJudgeArgs,
  preparing,
  readSources,
  readText,
  runAdapter,
  runCommand,
  secondsOption,
  withRunDir,
  type CommandResult,
  type JudgeArgs,
} from './judge-tools.ts';
import { takeProgressPath, writeProgress } from './progress/write.ts';
import type { JudgeReport } from './reporters/report.ts';
import { JudgeEnvironmentError, type Unchecked } from './reporters/types.ts';

/**
 * Go 判题：在练习的临时副本里编译出测试程序，再为清单里的每条用例单独起一个进程。
 * 一条用例 panic、死循环或调用 os.Exit，都不影响其他用例，也不用等满整节课的限时。
 */

const LESSON_KIT = fileURLToPath(new URL('../../lesson-kit-go', import.meta.url));
/** 单条用例的默认限时；Go 用例通常只要几毫秒 */
const CASE_TIMEOUT_MS = 5000;
/** 用例自己的看护（lesson-kit-go 的 Watch）没能结束进程时，多等这么久再强制结束 */
const KILL_GRACE_MS = 2000;
/** 出现卡住的用例之后，剩下的用例同时跑几条，免得一条条等满限时 */
const PARALLEL_AFTER_HANG = 4;
const EXE = process.platform === 'win32' ? '.exe' : '';
/** go build 认得这个名字，不会真的写文件 */
const DISCARD = process.platform === 'win32' ? 'NUL' : '/dev/null';

/** 判题的编译参数：-trimpath 让产物与临时目录无关，重复判题时能用上 Go 的编译缓存 */
const BUILD_FLAGS = ['-trimpath'];

/** 要求里专门讲数据竞争：没有竞态检测时，其余部分通过也不能说它满足 */
const ABOUT_RACES = /数据竞争|竞态/;

const RACE_UNAVAILABLE =
  /-race requires cgo|-race is only supported|-race is not supported|C compiler .* not found|cgo: C compiler/;

/** 竞态检测的报告，或 map 并发读写 */
const CONCURRENCY_PROBLEM = /^(?:WARNING: DATA RACE|fatal error: concurrent map)/m;

/** 判题目录里只给适配器用的文件，不放进练习的副本 */
const NOT_COPIED = new Set(['cases.json', 'README.md', 'run-grade.mjs']);

function describeUnavailableRace(output: string): Unchecked {
  const [, platform] = /-race is not supported on (\S+)/.exec(output) ?? [];
  return {
    what: '竞态检测',
    reason:
      platform !== undefined || output.includes('-race is only supported')
        ? `Go 在这个平台${platform === undefined ? '' : `（${platform}）`}上没有竞态检测，换一台 64 位的 macOS、Linux 或 Windows 电脑判题才会做`
        : '它需要 C 编译器，这台电脑没有找到。Linux 安装 gcc、Windows 安装 MinGW-w64，新开一个终端再判一次；装好了还是这样，运行 go env -w CGO_ENABLED=1',
  };
}

function goVersionOf(goMod: string): number[] {
  const [, major = '1', minor = '22', patch = '0'] =
    /^go (\d+)\.(\d+)(?:\.(\d+))?/m.exec(goMod) ?? [];
  return [Number(major), Number(minor), Number(patch)];
}

function moduleOf(goMod: string): string | undefined {
  return /^module\s+"?([^\s"]+)"?/m.exec(goMod)?.[1];
}

/** 每个有判题测试的目录都放一个小文件，让单条用例卡住时能说明停在哪一行。 */
function addWatchers(stage: string, tests: readonly string[]): string[] {
  const packages = new Set(tests.map((file) => dirname(file)));
  for (const dir of packages) {
    const file = tests.find((test) => dirname(test) === dir)!;
    const name = /^package\s+(\w+)/m.exec(readText(join(stage, file)))?.[1];
    if (name === undefined) throw new JudgeEnvironmentError(`${file} 没有写 package`);
    writeFileSync(
      join(stage, dir, 'zz_lessonkit_test.go'),
      `package ${name}\n\nimport "mll.local/lessonkit"\n\nfunc init() { lessonkit.Watch() }\n`,
    );
  }
  return [...packages];
}

/** 核对清单和判题代码：清单里的每条都要有对应的测试函数，多出来的测试函数也要登记。 */
function locateCases(
  stage: string,
  tests: readonly string[],
  cases: ReadonlyMap<string, string>,
): Map<string, string> {
  const dirs = new Map<string, string>();
  for (const file of tests) {
    for (const [, name] of readText(join(stage, file)).matchAll(
      /^func (Test\w*)\(\w+ \*testing\.T\)/gm,
    )) {
      if (dirs.has(name!)) throw new JudgeEnvironmentError(`判题代码里有两个 ${name}`);
      dirs.set(name!, dirname(file));
    }
  }
  const missing = [...cases.keys()].filter((name) => !dirs.has(name));
  const extra = [...dirs.keys()].filter((name) => !cases.has(name));
  if (missing.length > 0 || extra.length > 0) {
    throw new JudgeEnvironmentError(
      [
        'tests/cases.json 和判题代码对不上：',
        ...(missing.length > 0 ? [`判题代码里没有 ${missing.join('、')}`] : []),
        ...(extra.length > 0 ? [`清单里没有登记 ${extra.join('、')}`] : []),
      ].join('\n'),
    );
  }
  return dirs;
}

/** 练习代码里直接结束进程的位置。用例因此退出时，运行结果里看不出是哪一行 */
function findExits(stage: string, display: string): string[] {
  return listFiles(stage)
    .filter((file) => file.endsWith('.go') && !file.endsWith('_test.go'))
    .flatMap((file) =>
      readText(join(stage, file))
        .split('\n')
        .flatMap((line, index) =>
          /^(?!\s*\/\/).*\b(?:os\.Exit|log\.Fatal(?:f|ln)?)\(/.test(line)
            ? [`${display}${file} 第 ${index + 1} 行`]
            : [],
        ),
    );
}

function failToBuild(result: CommandResult, source: GoSource, cases: ReadonlyMap<string, string>) {
  const { output } = result;
  const failure = describeCompileFailure(output, source);
  if (failure !== undefined) return loadFailure(failure, [...cases.values()]);
  const text = output.trim().split('\n').slice(-8).join('\n');
  if (looksLikeNetworkFailure(output)) {
    throw new JudgeEnvironmentError(
      `Go 模块下载失败，检查网络后重试。国内网络可以先设置代理：go env -w GOPROXY=https://goproxy.cn,direct\n${text}`,
    );
  }
  const version = /requires go >= (\S+) \(running go ([^;)]+)/.exec(output);
  if (version !== null) {
    throw new JudgeEnvironmentError(
      `Go 版本太低：需要 ${version[1]} 或更高，现在是 ${version[2]}。到 https://go.dev/doc/install 安装新版本`,
    );
  }
  throw new JudgeEnvironmentError(`go 命令没有正常结束（退出码 ${result.code}）：\n${text}`);
}

async function judge(args: JudgeArgs): Promise<JudgeReport> {
  const progress = takeProgressPath();
  const { target, tests, reportPath } = args;
  if (tests === undefined) throw new JudgeEnvironmentError('Go 判题要给出 {tests}');
  const caseTimeoutMs = secondsOption(args, '--case-timeout', CASE_TIMEOUT_MS);
  const casesFile = join(tests, 'cases.json');
  if (!existsSync(casesFile)) throw new JudgeEnvironmentError('缺少 tests/cases.json');
  const cases = parseGoCases(readFileSync(casesFile, 'utf8'));
  const display = displayPrefix(target);

  return withRunDir(reportPath, async (runDir) => {
    const stage = join(runDir, 'target');
    // 学习者自己的测试不带进来：它们失败、编译不过或和判题重名，都不该影响判题
    copyTree(target, stage, (file) => !file.endsWith('_test.go'));
    const testFiles = listFiles(tests).filter((file) => file.endsWith('_test.go'));
    if (testFiles.length === 0) throw new JudgeEnvironmentError('tests/ 里没有 _test.go 文件');
    copyTree(tests, stage, (file) => !NOT_COPIED.has(file));

    const goMod = join(stage, 'go.mod');
    const module = existsSync(goMod) ? moduleOf(readText(goMod)) : undefined;
    if (module === undefined) {
      const results = loadFailure(
        {
          message: `编译没通过：${display}go.mod 不见了，或者里面没有 module 这一行`,
          expected: '练习目录里有和起始代码一样的 go.mod',
          actual: existsSync(goMod) ? 'go.mod 里没有 module' : '没有 go.mod',
        },
        [...cases.values()],
      );
      return { results };
    }
    const source: GoSource = {
      module,
      display,
      ...readSources(target, tests, (file) => file.endsWith('.go') && !file.endsWith('_test.go')),
    };
    const dirs = locateCases(stage, testFiles, cases);
    const packages = addWatchers(stage, testFiles);

    const versions = [readText(goMod), readText(join(LESSON_KIT, 'go.mod'))].map(goVersionOf);
    const newest = versions.sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!).at(-1)!;
    const workspace = join(runDir, 'go.work');
    writeFileSync(
      workspace,
      `go ${newest.join('.')}\n\nuse (\n\t./target\n\t${JSON.stringify(LESSON_KIT)}\n)\n`,
    );
    const bin = join(runDir, 'bin');
    mkdirSync(bin);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GO111MODULE: 'on',
      LESSON_TARGET: target,
      GOWORK: workspace,
      // 编译的临时文件放在判题目录里，被强制结束时由外层命令一起删掉
      GOTMPDIR: runDir,
    };
    const go = (goArgs: string[]) => runCommand(['go', ...goArgs], { cwd: stage, env });

    if (/^require\b/m.test(readText(goMod))) {
      const download = await preparing('正在准备 Go 依赖，第一次需要下载，不计入判题限时……', () =>
        go(['mod', 'download']),
      );
      if (download.code !== 0) return { results: failToBuild(download, source, cases) };
    }

    const build = async (extra: string[]): Promise<CommandResult> => {
      const flags = [...BUILD_FLAGS, ...extra];
      // 判题没有用到的包（如 cmd/demo）也要能编译
      const results = await Promise.all([
        go(['build', ...flags, '-o', DISCARD, './...']),
        ...packages.map((dir, index) =>
          go(['test', '-c', ...flags, '-o', join(bin, `${index}${EXE}`), `./${dir}`]),
        ),
      ]);
      process.stdout.write(results.map((result) => result.output).join(''));
      return results.find((result) => result.code !== 0) ?? results[0];
    };

    const notes: string[] = [];
    let unchecked: Unchecked | undefined;
    writeProgress(progress, { type: 'phase', text: '编译' });
    let built = await build(args.options.has('--race') ? ['-race'] : []);
    if (args.options.has('--race') && built.code !== 0 && RACE_UNAVAILABLE.test(built.output)) {
      unchecked = describeUnavailableRace(built.output);
      built = await build([]);
    }
    if (built.code !== 0) return { results: failToBuild(built, source, cases) };

    // 有锁却仍然出现并发问题时，看看锁是不是被复制了。只在用例没通过时运行，结果只算一次
    let vetted: Promise<string[]> | undefined;
    const copiedLocks = (): Promise<string[]> => {
      if (![...source.files.values()].some((text) => /\bsync\./.test(text))) {
        return Promise.resolve([]);
      }
      vetted ??= go(['vet', ...BUILD_FLAGS, '-copylocks', './...']).then(({ output }) =>
        describeCopiedLocks(output, source),
      );
      return vetted;
    };

    const exits = findExits(stage, display);
    const runCase = async (test: string) => {
      const dir = dirs.get(test)!;
      const command = [
        join(bin, `${packages.indexOf(dir)}${EXE}`),
        `-test.run=^${test}$`,
        '-test.v',
        '-test.paniconexit0',
      ];
      const result = await runCommand(command, {
        cwd: join(stage, dir),
        env: {
          ...env,
          LESSONKIT_MODULE: module,
          LESSONKIT_DISPLAY: display,
          LESSONKIT_CASE_TIMEOUT_MS: String(caseTimeoutMs),
          // 竞态检测的程序退出前默认要多等 1 秒
          GORACE: 'atexit_sleep_ms=50',
          GOTRACEBACK: 'all',
        },
        timeoutMs: caseTimeoutMs + KILL_GRACE_MS,
      });
      process.stdout.write(result.output);
      const run = { test, timeoutMs: caseTimeoutMs, ...result };
      const own = describeOwnTests(cases.get(test)!, result.output, {
        module,
        display,
        ...readSources(target, tests, (file) => file.endsWith('.go')),
      });
      if (own !== undefined) return own;
      const described = describeCase(cases.get(test)!, run, source, exits);
      if (described.passed || !CONCURRENCY_PROBLEM.test(result.output)) return described;
      return describeCase(cases.get(test)!, run, source, exits, await copiedLocks());
    };

    const names = [...cases.keys()];
    const results = new Map<string, Awaited<ReturnType<typeof runCase>>>();
    writeProgress(progress, { type: 'list', names: [...cases.values()] });
    let next = 0;
    let hung = false;
    const worker = async () => {
      while (next < names.length) {
        const name = names[next]!;
        next += 1;
        const started = performance.now();
        writeProgress(progress, { type: 'start', name: cases.get(name)!, at: Date.now() });
        const result = await runCase(name);
        results.set(name, result);
        writeProgress(progress, { type: 'result', result });
        if (hung || performance.now() - started < caseTimeoutMs) continue;
        hung = true;
        await Promise.all(Array.from({ length: PARALLEL_AFTER_HANG - 1 }, worker));
      }
    };
    await worker();
    // 没有竞态检测时，锁被复制只表现为数据不对，说明里看不出原因
    if ([...results.values()].some((result) => !result.passed) && vetted === undefined) {
      const locks = await copiedLocks();
      if (locks.length > 0) notes.push(`锁被复制了，加锁没有起作用。\n${locks.join('\n')}`);
    }
    // Add 写晚了不一定被竞态检测抓到，这时只表现为结果少了
    const failed = [...results.values()].filter((result) => !result.passed);
    const late = findLateAdds(source).filter(
      (item) => !failed.some((result) => result.actual?.includes(item)),
    );
    if (failed.length > 0 && late.length > 0) {
      notes.push(
        `wg.Add 写在了 goroutine 里面，wg.Wait 可能等不到它就放行了。${ADD_BEFORE_GO}\n${late.join('\n')}`,
      );
    }
    return {
      results: names.map((name) => {
        const result = results.get(name)!;
        return unchecked !== undefined && result.passed && ABOUT_RACES.test(result.name)
          ? { ...result, unchecked: true as const }
          : result;
      }),
      ...(unchecked === undefined ? {} : { unchecked }),
      ...(notes.length === 0 ? {} : { notes }),
    };
  });
}

await runAdapter(
  process.argv.slice(2),
  (argv) => parseJudgeArgs(argv, ['--race'], ['--case-timeout']),
  judge,
);
