import { appendFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JavaSource } from './java-compile.ts';
import { describeMavenRun, mavenErrors, MISSING_ARTIFACT } from './java-maven.ts';
import {
  collectResults,
  describeBuildFailure,
  finalResults,
  parseEvents,
  parseJavaCases,
  topLevelTypes,
  transferError,
  type JavaCase,
  type JavaEvent,
} from './java-output.ts';
import { canRelaunch, judgeBudgetMs, relaunchTimeoutMs } from './java-relaunch.ts';
import { hasArgLineProperty, limitArgLine, MAVEN_LIMITS, testLimits } from './jvm-limits.ts';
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
import { killedBySystem } from './environment.ts';
import { killProcesses, processTree } from './process-tree.ts';
import { JudgeEnvironmentError, type CaseResult } from './reporters/types.ts';

/**
 * Java 判题：把判题测试和 packages/lesson-kit-java 的源码放进练习的临时副本，由 Maven 编译和运行。
 * 每条用例的结果由 lesson-kit-java 里的 JUnit 扩展写进事件文件，测试进程中途退出也能知道跑到了哪一条。
 */

const LESSON_KIT = fileURLToPath(new URL('../../lesson-kit-java/src', import.meta.url));
const KIT_PACKAGE = 'mll/lessonkit';
const EXTENSION_SERVICE = 'META-INF/services/org.junit.jupiter.api.extension.Extension';
const CASE_TIMEOUT_MS = 5000;
const NOT_COPIED = new Set(['README.md', 'grade.mjs', 'run-grade.mjs']);

const DEPENDENCY_NOTICE = '正在下载 Maven 依赖，只有第一次需要，不计入判题限时……';

/** 把判题测试放进练习副本，返回放了测试源码的模块目录（单模块是 ['']）。 */
function addTests(stage: string, tests: string | undefined): string[] {
  if (tests !== undefined) {
    // 学习者自己的测试不带进来：它们失败、编译不过或和判题重名，都不该影响判题
    const files = listFiles(tests).filter((file) => !NOT_COPIED.has(file));
    const flat = files.includes('GradeTest.java');
    if (!flat && !files.some((file) => /(?:^|\/)src\/test\/java\/.*\.java$/.test(file))) {
      throw new JudgeEnvironmentError('tests/ 里没有 src/test/java/…/*.java');
    }
    for (const dir of testDirs(stage)) rmSync(join(stage, dir), { recursive: true, force: true });
    if (flat) {
      const name = /^\s*package\s+([\w.]+)\s*;/m.exec(readText(join(tests, 'GradeTest.java')))?.[1];
      const dir = join(stage, 'src/test/java', ...(name?.split('.') ?? []));
      mkdirSync(dir, { recursive: true });
      cpSync(join(tests, 'GradeTest.java'), join(dir, 'GradeTest.java'));
    } else {
      // 判题目录自带 pom.xml 时，单模块项目用它代替练习的；多模块项目保留练习的根 pom.xml
      const pom = join(stage, 'pom.xml');
      const multiModule = existsSync(pom) && /<module>/.test(readText(pom));
      copyTree(
        tests,
        stage,
        (file) => !NOT_COPIED.has(file) && !(multiModule && file === 'pom.xml'),
      );
    }
  }
  const modules = [
    ...new Set(
      listFiles(stage).flatMap((file) => {
        const match = /^(.*?)src\/test\/java\/.*\.java$/.exec(file);
        return match === null ? [] : [match[1]!];
      }),
    ),
  ];
  for (const module of modules) {
    copyTree(LESSON_KIT, join(stage, module, 'src/test/java'));
    const service = join(stage, module, 'src/test/resources', EXTENSION_SERVICE);
    mkdirSync(dirname(service), { recursive: true });
    appendFileSync(service, '\nmll.lessonkit.JudgeExtension\n');
  }
  return modules;
}

/**
 * 判题的类和练习的类同包同名时，编译不报错，运行时用的是判题的那个，学习者的代码根本没有运行。
 * 所以先比较名字。
 */
function findClash(
  stage: string,
  modules: readonly string[],
  display: string,
): Omit<CaseResult, 'name' | 'passed'> | undefined {
  const types = (dir: string) =>
    listFiles(join(stage, dir))
      .filter((file) => file.endsWith('.java'))
      .flatMap((file) =>
        topLevelTypes(readText(join(stage, dir, file))).map((type) => ({
          type,
          file: `${dir}/${file}`,
        })),
      );
  const repeated = modules.flatMap((module) => {
    const grade = new Set(types(`${module}src/test/java`).map(({ type }) => type));
    return types(`${module}src/main/java`).filter(({ type }) => grade.has(type));
  });
  if (repeated.length === 0) return undefined;
  return {
    message: '你起的类名和判题代码里的重复了，没法判题。你的写法没有错，换一个名字就能判',
    expected: '自己加的类不和判题代码重名',
    actual: repeated
      .map(
        ({ type, file }) =>
          `${display}${file}：${type.replace(/^.*\./, '')} 这个名字判题代码也在用`,
      )
      .join('\n'),
  };
}

function testDirs(stage: string): string[] {
  return [
    ...new Set(
      listFiles(stage).flatMap((file) => /^(?:.*\/)?src\/test(?=\/)/.exec(file)?.[0] ?? []),
    ),
  ];
}

function listCases(stage: string, modules: readonly string[]): JavaCase[] {
  const cases = modules.flatMap((module) => {
    const root = join(stage, module, 'src/test/java');
    return listFiles(root)
      .filter((file) => file.endsWith('.java') && !file.startsWith(`${KIT_PACKAGE}/`))
      .sort()
      .flatMap((file) => parseJavaCases(readText(join(root, file))));
  });
  for (const field of ['key', 'name'] as const) {
    const values = cases.map((item) => item[field]);
    const repeated = values.find((value, index) => values.indexOf(value) !== index);
    if (repeated !== undefined) {
      throw new JudgeEnvironmentError(
        `判题代码里有重复的${field === 'key' ? '用例方法' : '要求'}：${repeated}`,
      );
    }
  }
  return cases;
}

async function judge(args: JudgeArgs): Promise<JudgeReport> {
  const progress = takeProgressPath();
  const { target, tests, reportPath } = args;
  const started = performance.now();
  const budgetMs = judgeBudgetMs(process.env);
  const caseTimeoutMs = secondsOption(args, '--case-timeout', CASE_TIMEOUT_MS);
  const testJvm = testLimits(args.options.get('--heap'));
  const display = displayPrefix(target);
  // 练习的根目录可以没有 pom.xml（如工程放在子目录里，由用例另起 Maven）：起始代码里就没有，
  // 并且 tests/ 自带一份用来编译判题代码
  const withoutPom =
    tests !== undefined &&
    existsSync(join(tests, 'pom.xml')) &&
    !existsSync(join(dirname(tests), 'starter/pom.xml'));
  if (!withoutPom && !existsSync(join(target, 'pom.xml'))) {
    return {
      results: loadFailure(
        {
          message: `没有找到 ${display}pom.xml`,
          expected: '练习目录里有和起始代码一样的 pom.xml',
          actual: '没有 pom.xml',
        },
        [],
      ),
    };
  }

  return withRunDir(reportPath, async (runDir) => {
    const stage = join(runDir, 'project');
    copyTree(target, stage);
    const modules = addTests(stage, tests);
    const cases = listCases(stage, modules);
    if (cases.length === 0 && tests !== undefined) {
      throw new JudgeEnvironmentError('判题代码里没有 @Test 用例');
    }
    const names = cases.map((item) => item.name);
    const clash = tests === undefined ? undefined : findClash(stage, modules, display);
    if (clash !== undefined) return { results: loadFailure(clash, names) };
    const learner = readSources(target, tests, (file) => /(?:^|\/)src\/main\/.*\.java$/.test(file));
    // 判题代码也读进来：错误报在它里面时，从那一行调用的方法找到学习者的声明
    const grading = listFiles(stage).filter((file) => /(?:^|\/)src\/test\/.*\.java$/.test(file));
    const source: JavaSource = {
      stage,
      display,
      files: new Map([
        ...learner.files,
        ...grading.map((file) => [file, readText(join(stage, file))] as const),
      ]),
      untouched: learner.untouched,
    };
    const withOwnTests = (): JavaSource => ({
      stage,
      display,
      ...readSources(target, tests, (file) => file.endsWith('.java')),
    });
    let ownArgLine = false;
    for (const file of listFiles(stage).filter((name) => /(?:^|\/)pom\.xml$/.test(name))) {
      const pom = readText(join(stage, file));
      ownArgLine ||= hasArgLineProperty(pom);
      const limited = limitArgLine(pom, testJvm);
      if (limited !== pom) writeFileSync(join(stage, file), limited);
    }
    const eventsFile = join(runDir, 'events.jsonl');
    writeFileSync(eventsFile, '');

    const repo = process.env.MLL_MAVEN_REPO?.trim();
    const packaging =
      args.options.has('--package') || (tests !== undefined && existsSync(join(tests, 'pom.xml')));
    const maven = (
      extra: string[],
      env: NodeJS.ProcessEnv = {},
      timeoutMs?: number,
    ): Promise<CommandResult> =>
      runUntil(
        timeoutMs,
        [
          'mvn',
          '-B',
          '-q',
          '-ntp',
          ...extra,
          ...(repo ? [`-Dmaven.repo.local=${resolve(repo)}`] : []),
          '-Dstyle.color=never',
          '-DskipTests=false',
          '-Dmaven.test.skip=false',
          '-Djunit.jupiter.extensions.autodetection.enabled=true',
          ...(ownArgLine ? [] : [`-DargLine=${testJvm}`]),
          `-DtargetDir=${stage}`,
          '-f',
          join(stage, 'pom.xml'),
          // 多模块课用 package 同时执行测试，并生成下游测试会检查的模块 JAR
          packaging ? 'package' : 'test',
        ],
        {
          cwd: stage,
          env: {
            ...process.env,
            // 编译器的说明按系统语言翻译，固定成英文才能认出常见错误；中文路径要按 UTF-8 输出
            MAVEN_OPTS: `${MAVEN_LIMITS} ${process.env.MAVEN_OPTS ?? ''} -Duser.language=en -Duser.country=US -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -XX:TieredStopAtLevel=1`,
            LESSON_TARGET: target,
            ...(tests === undefined ? {} : { MLL_JUDGE_TESTS: tests }),
            MLL_JUDGE_EVENTS: eventsFile,
            MLL_JUDGE_STAGE: stage,
            MLL_JUDGE_DISPLAY: display,
            // 用例自己启动的 Java 进程（LearnerTests）用同样的上限
            MLL_TEST_JVM: testJvm,
            MLL_CASE_TIMEOUT_MS: String(caseTimeoutMs),
            // Spring Boot 从这里读 server.address。默认监听所有地址，别的程序占着 127.0.0.1 的同一个端口时
            // 也能启动成功（macOS），判题的请求却会发给那个程序
            SERVER_ADDRESS: '127.0.0.1',
            ...env,
          },
        },
      );

    writeProgress(progress, { type: 'phase', text: 'Maven 编译' });
    const stopRecording = recordProgress(progress, eventsFile, cases);

    // 先只用本地仓库。缺依赖时单独联网下载一次：期间不运行用例，也不计入判题限时
    let result = await maven(['-o']);
    // 不运行用例，只把判题要用的都准备一遍。记到别的文件里，不影响已有的结果
    const prepare = (mode: '-o' | '-U') =>
      maven([mode], { MLL_JUDGE_PREPARE: '1', MLL_JUDGE_EVENTS: join(runDir, 'prepare.jsonl') });
    // 用例自己又启动 Maven 的课，缺依赖的报错在用例的说明里，那里可能只剩下中文。
    // 离线准备一遍就知道缺的是判题自己要用的，还是学习者的工程里写的
    const lacksInside =
      result.code !== 0 &&
      !MISSING_ARTIFACT.test(result.output) &&
      /依赖|插件|下载|offline|resolved/.test(readText(eventsFile)) &&
      MISSING_ARTIFACT.test((await prepare('-o')).output);
    let downloadMs = 0;
    if (result.code !== 0 && (lacksInside || MISSING_ARTIFACT.test(result.output))) {
      const downloadStarted = performance.now();
      const download = await preparing(DEPENDENCY_NOTICE, () => prepare('-U'));
      downloadMs = performance.now() - downloadStarted;
      if (download.code === 0) {
        writeFileSync(eventsFile, '');
        result = await maven(['-o']);
        // 用例跑过了，说明判题要用的都在：输出里再有这些话，是用例在说学习者的工程
        const ran = readText(eventsFile).trim() !== '';
        if (result.code !== 0 && !ran && MISSING_ARTIFACT.test(result.output)) {
          throw notDownloaded(result);
        }
      } else if (lacksInside) throw notDownloaded(download);
      else result = download;
    }

    const events = (): JavaEvent[] =>
      parseEvents(readText(eventsFile)).map(({ maven: run, ...event }) =>
        run === undefined
          ? event
          : {
              ...event,
              ...describeMavenRun(
                event.message ?? '',
                run,
                run.shown === '' ? withOwnTests() : source,
              ),
            },
      );
    let logs = result.output;
    if (events().length === 0) {
      process.stdout.write(logs);
      if (result.code !== 0) return { results: failToBuild(result, source, names) };
      if (tests !== undefined) {
        throw new JudgeEnvironmentError(
          `Maven 正常结束，但没有运行判题用例：检查 pom.xml 有没有 junit-jupiter 依赖和 maven-surefire-plugin 3.x\n${mavenErrors(logs)}`,
        );
      }
    }

    // 有用例让测试进程退出（System.exit、停不下来的死循环）：再起进程跑还没有结果的
    let outOfTime: boolean;
    while (true) {
      const all = events();
      const { results, unfinished } = collectResults(all);
      // 再起的进程到时间被这里结束了：正在跑的那条不是它让进程退出的，和后面的一样算没验证
      outOfTime = result.killed;
      if (outOfTime) break;
      if (unfinished !== undefined) record(eventsFile, crashed(unfinished, result.output));
      const left = cases.filter((item) => !results.has(item.key) && item.key !== unfinished);
      const classFailed = all.some((event) => event.type === 'class');
      if (left.length === 0 || result.code === 0 || classFailed) break;
      const spentMs = performance.now() - started - downloadMs;
      outOfTime = !canRelaunch(spentMs, budgetMs, caseTimeoutMs);
      if (outOfTime) break;
      const finished = [...results.keys(), ...(unfinished === undefined ? [] : [unfinished])];
      for (const key of finished) record(eventsFile, { type: 'done', key });
      const before = finished.length;
      result = await maven(['-o'], {}, relaunchTimeoutMs(spentMs, budgetMs));
      logs += result.output;
      if (!result.killed && collectResults(events()).results.size <= before) break;
    }
    process.stdout.write(logs);
    stopRecording();

    const unnamed = cases.filter((item) => !item.named).map((item) => item.name);
    return {
      results: finalResults(cases, events(), outOfTime ? OUT_OF_TIME : notReached(result)),
      ...(unnamed.length === 0 ? {} : { unnamed }),
    };
  });
}

/**
 * 运行命令，到时间就连它启动的进程一起结束。只结束 Maven 的话，测试进程会留下来继续占着 CPU：
 * 学习者判题时有外层命令清理整个进程组，直接运行适配器时没有。
 * process-tree.ts 在 Windows 上不列进程，这里没有另外处理，只结束 Maven 自己，测试进程可能留下。
 * 没有传 timeoutMs 时不限时：第一次运行由外层判题命令的总限时管，直接运行适配器时没有人管。
 */
async function runUntil(
  timeoutMs: number | undefined,
  command: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<CommandResult> {
  if (timeoutMs === undefined) return runCommand(command, options);
  let killed = false;
  // 要在 Maven 结束之前查：它一结束，测试进程就不在这棵树上了
  const timer = setTimeout(() => {
    killed = true;
    killProcesses(processTree(process.pid).filter(({ pid }) => pid !== process.pid));
  }, timeoutMs);
  try {
    const result = await runCommand(command, { ...options, timeoutMs });
    return { ...result, killed: killed || result.killed };
  } finally {
    clearTimeout(timer);
  }
}

const RECORD_MS = 500;

/** 测试进程边跑边把事件写进 eventsFile，定时整理成结果，判题超时时外层命令能读到 */
function recordProgress(
  progress: string | undefined,
  eventsFile: string,
  cases: readonly JavaCase[],
): () => void {
  if (progress === undefined) return () => {};
  let seen = '';
  const timer = setInterval(() => {
    const text = readText(eventsFile);
    if (text === seen) return;
    seen = text;
    const events = parseEvents(text);
    const { unfinished } = collectResults(events);
    const running = cases.find(({ key }) => key === unfinished)?.name;
    writeProgress(progress, {
      type: 'snapshot',
      results: finalResults(cases, events, { message: '判题的时间用完了，没有轮到这一条' }),
      ...(running === undefined ? {} : { running }),
    });
  }, RECORD_MS);
  timer.unref();
  return () => clearInterval(timer);
}

const OUT_OF_TIME = {
  message: '还没有验证：前面有用例超时或让测试进程退出，判题的时间用完了',
  expected: '先改好前面的，再判一次',
  actual: '这条没有运行',
};

/** 测试进程结束了，这几条却没有留下结果。原因只在 Maven 的输出里 */
function notReached({ code, output }: CommandResult) {
  const forked = /Process Exit Code: (\d+)/.exec(output)?.[1];
  const errors = mavenErrors(output, 4) || output.trim().split('\n').slice(-4).join('\n');
  return {
    message: '测试进程没有跑到这一条，说不出你的代码对不对',
    expected: '每条要求都实际运行一次',
    actual: [
      `Maven 的退出码是 ${code}${forked === undefined ? '' : `，测试进程的退出码是 ${forked}`}`,
      errors === '' ? 'Maven 没有留下别的输出' : errors,
    ].join('\n'),
  };
}

function record(eventsFile: string, event: JavaEvent): void {
  appendFileSync(eventsFile, `${JSON.stringify(event)}\n`);
}

/** 用例开始了却没有留下结果，也没有调用 System.exit 的记录 */
function crashed(key: string, output: string): JavaEvent {
  // 堆有上限，练习代码再怎么申请也不会让系统来结束它
  if (killedBySystem(output)) {
    throw new JudgeEnvironmentError(
      '测试进程被系统强制结束了，多半是电脑的内存不够。关掉占内存的程序，再判一次。',
    );
  }
  const memory = /OutOfMemoryError/.test(output);
  return {
    type: 'fail',
    key,
    message: `运行这条用例时 Java 进程突然退出了${memory ? '：内存用完了' : ''}`,
    expected: '用例正常运行结束',
    actual: memory
      ? 'java.lang.OutOfMemoryError'
      : '进程没有留下原因，可能调用了 Runtime.halt，或被系统强制结束',
  };
}

function notDownloaded({ output }: Pick<CommandResult, 'output'>): JudgeEnvironmentError {
  return new JudgeEnvironmentError(
    [
      '判题需要的依赖没有下载完整。连上网以后再判一次，会接着下载，已经下载好的部分不用再下。',
      '网络正常却一直失败时，多半要配置代理或镜像。Maven 不读 HTTP_PROXY、HTTPS_PROXY 环境变量，要写在 ~/.m2/settings.xml：https://maven.apache.org/guides/mini/guide-proxies.html',
      transferError(output),
    ].join('\n'),
  );
}

function failToBuild(
  { output }: CommandResult,
  source: JavaSource,
  names: readonly string[],
): CaseResult[] {
  const failure = describeBuildFailure(output, source);
  if (failure !== undefined) return loadFailure(failure, names);
  const errors = mavenErrors(output);
  if (looksLikeNetworkFailure(output) || MISSING_ARTIFACT.test(output)) {
    throw notDownloaded({ output });
  }
  if (
    /release version \d+ not supported|invalid target release|requires (?:at least )?Java/i.test(
      output,
    )
  ) {
    throw new JudgeEnvironmentError(
      `Maven 用的 JDK 版本太低：运行 mvn -v 看它用的是哪个 Java，把 JAVA_HOME 指到 JDK 21 或更高版本\n${errors}`,
    );
  }
  return loadFailure(
    {
      message: 'Maven 构建没有完成，判题测试还没有开始运行',
      expected: '在练习目录运行 mvn test 能完成构建',
      actual: errors === '' ? output.trim().split('\n').slice(-6).join('\n') : errors,
      stack: output.trim(),
    },
    names,
  );
}

await runAdapter(
  process.argv.slice(2),
  (argv) => parseJudgeArgs(argv, ['--package'], ['--case-timeout', '--heap']),
  judge,
);
