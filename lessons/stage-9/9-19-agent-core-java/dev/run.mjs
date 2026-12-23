import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  describeBuildFailure,
  mavenErrors,
  transferError,
} from '../../../../packages/lesson-cli/src/java-output.ts';
import {
  copyTree,
  displayPrefix,
  listFiles,
  loadFailure,
  looksLikeNetworkFailure,
  preparing,
  readSources,
  runCommand,
  withRunDir,
} from '../../../../packages/lesson-cli/src/judge-tools.ts';
import { MAVEN_LIMITS, testLimits } from '../../../../packages/lesson-cli/src/jvm-limits.ts';
import { parseJUnitXml } from '../../../../packages/lesson-cli/src/reporters/junit.ts';

// 用法：
//   node run.mjs demo <服务目录>                                打包并启动服务
//   node run.mjs test <服务目录> <契约测试的 cli.ts> <报告路径>    打包并跑契约测试

const [mode, input, runner, report] = process.argv.slice(2);
if (input === undefined || (mode !== 'demo' && mode !== 'test')) {
  throw new Error('需要指定 demo 或 test 及 Java 服务目录');
}
if (mode === 'test' && (runner === undefined || report === undefined)) {
  throw new Error('判题还需指定契约运行器和报告路径');
}
const target = resolve(input);
const lesson = fileURLToPath(new URL('..', import.meta.url));
const reference = fileURLToPath(new URL('../../../../projects/agent-core/java', import.meta.url));

/** 不带上限时，JVM 的堆可以长到电脑内存的四分之一 */
const SERVICE_LIMITS = testLimits('512').split(' ');
/** 编译和运行的输出固定用 UTF-8，不随系统语言变 */
const UTF8 = ['-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8'];

let child;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    interrupted = true;
    child?.kill(signal);
  });
}

async function run(command, args, options) {
  if (interrupted) return 1;
  child = spawn(command, args, { stdio: 'inherit', ...options });
  const [code] = await once(child, 'close');
  return code ?? 1;
}

/**
 * 打包，不编译也不运行学习者自己的测试。先只用本地仓库；缺依赖时联网下载，不计入判题限时。
 * 失败时返回 Maven 的输出，成功返回 undefined。
 */
async function build(dir) {
  const repo = process.env.MLL_MAVEN_REPO?.trim();
  const maven = (option) =>
    runCommand(
      [
        'mvn',
        ...['-B', '-q', '-ntp', option],
        ...(repo ? [`-Dmaven.repo.local=${resolve(repo)}`] : []),
        ...['-Dstyle.color=never', '-Dmaven.test.skip=true', '-f', join(dir, 'pom.xml'), 'package'],
      ],
      {
        cwd: dir,
        env: {
          ...process.env,
          MAVEN_OPTS: [
            MAVEN_LIMITS,
            process.env.MAVEN_OPTS ?? '',
            ...['-Duser.language=en', '-Duser.country=US', ...UTF8],
          ].join(' '),
        },
      },
    );
  let result = await maven('-o');
  if (result.code !== 0 && /offline mode|has not been downloaded/.test(result.output)) {
    result = await preparing('正在下载 Maven 依赖，只有第一次需要，不计入判题限时……', () =>
      maven('-U'),
    );
  }
  return result.code === 0 ? undefined : result.output;
}

async function demo() {
  const failure = await build(target);
  if (failure !== undefined) {
    process.stderr.write(`${mavenErrors(failure) || failure}\n`);
    return 1;
  }
  return run('java', [...SERVICE_LIMITS, '-jar', join(target, 'target', 'agent-core-java.jar')], {
    cwd: target,
    env: { ...process.env, API_KEYS: process.env.API_KEYS || 'demo-key' },
  });
}

/**
 * 按课文的步骤分批跑，前一批有没满足的要求，后面的就不跑：后面的步骤都建立在前面之上，
 * 每个测试文件都要启动几次 JVM，全部跑完要几分钟。
 *
 * first 是这一步最基本的一条，先跑。它没满足时，这一步其余的多半都要等到时限才有结果。
 * wholeFile：连同它所在的整个文件一起跑，后面不用再跑一遍；不设时只跑这一条。
 */
const BATCHES = [
  { steps: [1, 2, 3], files: /^0[0-3]-/ },
  {
    steps: [4],
    files: /^04-/,
    first: {
      file: '04-executor.test.ts',
      wholeFile: true,
      name: '事件依次为 run.started、若干 message.delta、message.completed、run.completed，序号从 1 连续',
    },
  },
  {
    steps: [5],
    files: /^05-/,
    first: {
      file: '05-approvals.test.ts',
      name: 'approve 后：tool.approval_resolved 带最终参数，执行工具，任务完成并回复「已保存」',
    },
  },
  { steps: [6], files: /^06-/ },
  { steps: [7], files: /^07-/ },
  { steps: [8], files: /^08-/ },
];

/** 用例名以「第 N 步」开头；起始代码已提供的那些没有，算第 0 步。 */
const stepOf = ({ name }) => Number(/^第 (\d) 步/.exec(name)?.[1] ?? 0);

function contract() {
  return withRunDir(report, async (runDir) => {
    // 在临时副本里打包：正在运行的服务用着 target/ 里的 JAR，覆盖它会让那个进程出错
    const stage = join(runDir, 'project');
    copyTree(target, stage);
    const failure = await build(stage);
    if (failure !== undefined) {
      writeFileSync(report, JSON.stringify(explain(failure, stage)));
      return 1;
    }
    const options = await speedUp(join(stage, 'target', 'agent-core-java.jar'), runDir);
    writeConfig(stage, runDir, options);
    const results = await judge(runDir);
    writeFileSync(report, JSON.stringify({ results }));
    return results.every((result) => result.passed) ? 0 : 1;
  });
}

async function judge(runDir) {
  const files = readdirSync(join(dirname(runner), '..', 'tests')).filter((name) =>
    name.endsWith('.test.ts'),
  );
  const unlisted = files.filter((name) => !BATCHES.some((batch) => batch.files.test(name)));
  if (unlisted.length > 0) throw new Error(`契约测试有没排进批次的文件：${unlisted.join('、')}`);

  const wanted = stepsToVerify();
  const batches = BATCHES.filter(
    ({ steps }) => wanted === undefined || steps.some((step) => wanted.has(step)),
  );
  const results = [];
  for (const [index, batch] of batches.entries()) {
    const names = files.filter((name) => batch.files.test(name));
    const later = files.filter((name) =>
      batches.slice(index + 1).some((next) => next.files.test(name)),
    );
    const label = `第 ${batch.steps.length > 1 ? `${batch.steps[0]}～${batch.steps.at(-1)}` : batch.steps[0]} 步`;

    if (batch.first !== undefined) {
      const { first, others } = await runFirst(runDir, batch.first, `first-${index}`);
      if (!first.passed) {
        const known = new Set([first, ...others].map(({ name }) => name));
        const waiting = await listContract(runDir, [...names, ...later]);
        const reason = `先让${label}最基本的一条「${batch.first.name}」满足，这条没有跑`;
        return [
          ...results,
          first,
          ...others,
          ...waiting
            .filter(({ name }) => !known.has(name))
            .map((result) => ({ ...result, message: reason })),
        ];
      }
      if (batch.first.wholeFile) {
        results.push(first, ...others);
        names.splice(names.indexOf(batch.first.file), 1);
      }
    }

    results.push(...(await runContract(runDir, names, `batch-${index}`)));
    const stopped = existsSync(join(runDir, 'stopped'));
    // Windows 上有几条要求没法检查，一直是跳过；它们不拦着后面的步骤。
    // 第 4 步的文件里带着几条第 5 步的要求，也不拦
    const done = results.every(
      (result) => result.passed || result.skipped || stepOf(result) > batch.steps.at(-1),
    );
    if (done && !stopped) continue;
    const reason = stopped
      ? '前面很多要求等到超时还没有结果，判题提前结束，这条没有跑'
      : `${label}还有没满足的要求，先完成它们，这条没有跑`;
    if (later.length > 0) results.push(...(await listContract(runDir, later)));
    return results.map((result) =>
      result.skipped === true && result.message === undefined
        ? { ...result, message: reason }
        : result,
    );
  }
  return results;
}

/**
 * check:lessons 把参考答案改错一处、放在仓库外判。认出是 wrong/cases.json 里的哪一份，
 * 只跑它声明的那几步：每一份都从头跑，整节课要多花好几分钟。学习者的目录不会走到这里。
 */
function stepsToVerify() {
  if (displayPrefix(target) !== '') return undefined;
  const { cases } = JSON.parse(readFileSync(join(lesson, 'wrong', 'cases.json'), 'utf8'));
  const textOf = (value) => (Array.isArray(value) ? value.join('\n') : value);
  const matched = cases.find(({ edits }) =>
    edits.every(({ file }) => {
      const wrong = edits
        .filter((edit) => edit.file === file)
        .reduce(
          (source, { find, replace }) => source.replace(textOf(find), () => textOf(replace)),
          readFileSync(join(reference, file), 'utf8'),
        );
      return readFileSync(join(target, file), 'utf8') === wrong;
    }),
  );
  return matched && new Set(matched.fails.map((name) => stepOf({ name })));
}

/**
 * 全部跑完要启动五十多次服务，启动占了判题的大半时间。三件事省下一半：
 * - 把 JAR 解开成普通的类路径。Spring Boot 的 JAR 里套着 JAR，下一条的归档只认普通类路径；
 * - 先启动一次，把加载过的类存成归档（CDS），以后启动直接映射进内存；
 * - SQLite 的本地库只解压一次。默认每次启动都解压一份新的，系统要重新检查它。
 *
 * 哪一件没做成就不做，服务照样能启动，出了什么错由契约测试说明。
 */
async function speedUp(jar, runDir) {
  const run = (command) => runCommand(command, { cwd: runDir, env: process.env });
  const app = join(runDir, 'app');
  const extracted = await run([
    ...['java', '-Djarmode=tools', '-jar', jar, 'extract', '--destination', app],
  ]);
  if (extracted.code !== 0) return ['-jar', jar];

  const options = ['-XX:TieredStopAtLevel=1', '-XX:+UseSerialGC'];
  const library = readdirSync(join(app, 'lib')).find((name) => name.startsWith('sqlite-jdbc-'));
  if (library !== undefined) {
    const path = join(app, 'lib', library);
    const { output } = await run(['java', '-cp', path, 'org.sqlite.util.OSInfo']);
    const folder = `org/sqlite/native/${output.trim()}`;
    await run(['jar', 'xf', path, folder]);
    const [native] = listFiles(join(runDir, folder));
    if (native !== undefined) {
      options.push(
        `-Dorg.sqlite.lib.path=${join(runDir, folder)}`,
        `-Dorg.sqlite.lib.name=${native}`,
      );
    }
  }

  const start = ['-jar', join(app, basename(jar))];
  const archive = join(runDir, 'classes.jsa');
  await runCommand(
    [
      ...['java', ...options, `-XX:ArchiveClassesAtExit=${archive}`],
      ...['-Dspring.context.exit=onRefresh', ...start],
    ],
    {
      cwd: runDir,
      env: { ...process.env, API_KEYS: 'k', PORT: '0', DB_PATH: join(runDir, 'warm-up.db') },
      timeoutMs: 60_000,
    },
  );
  if (existsSync(archive)) options.push(`-XX:SharedArchiveFile=${archive}`);
  return [...options, ...start];
}

/** 契约测试读的启动说明。日志另存一份，没满足的要求才能附上服务端的异常。 */
function writeConfig(stage, runDir, options) {
  const config = JSON.parse(readFileSync(join(target, 'agent-core.json'), 'utf8'));
  // 学习者在 agent-core.json 里自己加的 JVM 选项
  const own = config.start.slice(1, config.start.indexOf('-jar'));
  // 连接一直被占着时，默认等 30 秒才报错，每条要求都要多等这么久。规格要求任务 5 秒内开始执行，
  // 等连接超过 6 秒的已经不合要求。学习者自己设过的以他的为准
  const pool = join(runDir, 'hikari.properties');
  writeFileSync(pool, 'connectionTimeout=6000\n');
  writeFileSync(
    join(runDir, 'agent-core.json'),
    JSON.stringify({
      ...config,
      start: [
        ...['java', ...SERVICE_LIMITS, ...UTF8, ...own],
        // PID 由 Spring Boot 换成进程号，每个实例写自己的文件
        ...[`-Dlogging.file.name=${join(runDir, 'logs', '${PID}.log')}`],
        ...[`-Dhikaricp.configurationFile=${pool}`, ...options],
      ],
      cwd: stage,
    }),
  );
}

/** 跑一批契约测试。每个文件启动自己的 JVM，同时跑 2 个文件；不设时按 CPU 核数，十几个会一起启动。 */
async function runContract(runDir, files, name, options = []) {
  const part = join(runDir, `${name}.xml`);
  await run(
    process.execPath,
    [
      ...[runner, '--target', runDir, '--junit', part, '--'],
      ...files.map((file) => `tests/${file}`),
      ...['--maxWorkers=2', `--reporter=${join(lesson, 'dev', 'contract-reporter.mjs')}`],
      ...options,
    ],
    { env: { ...process.env, MLL_JUDGE_DIR: runDir, MLL_JUDGE_PREFIX: displayPrefix(target) } },
  );
  if (interrupted || !existsSync(part)) throw new Error('契约测试没有跑完');
  return parseJUnitXml(readFileSync(part, 'utf8'));
}

/** 列出这些文件里的全部要求，不运行：名字匹配不到任何用例，每条都标成跳过。 */
function listContract(runDir, files) {
  return runContract(runDir, files, 'waiting', ['--testNamePattern=(?!)']);
}

async function runFirst(runDir, { file, name, wholeFile }, part) {
  const pattern = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const only = wholeFile ? [] : [`--testNamePattern=${pattern}`];
  const results = await runContract(runDir, [file], part, only);
  // 服务没能启动时，报告里没有这一条，只有启动失败的说明
  const first =
    results.find((result) => result.loadFailed === true) ??
    results.find((result) => result.name.endsWith(` > ${name}`));
  if (first === undefined) throw new Error(`契约测试里没有「${name}」`);
  const others = wholeFile ? results.filter((result) => result !== first) : [];
  if (first.passed || !/仍是 queued/.test(first.message ?? '')) return { first, others };
  // 任务都不执行，这个文件里其余的结果说明不了什么
  return {
    first: {
      ...first,
      message:
        '发起的任务没有开始执行。RunExecutor.onCreated 还没写的话，先写它；写了还是这样，看 RunService.create 上有没有 @Transactional：没有事务，「提交之后」的通知会被直接丢掉，也不报错',
      expected: '任务创建后 5 秒内离开 queued',
      actual: '5 秒后还是 queued',
    },
    others: [],
  };
}

/** 判题报告：编译错误说明是哪个文件哪一行，下载失败和 JDK 版本不对算环境问题。 */
function explain(output, stage) {
  if (looksLikeNetworkFailure(output)) {
    return {
      results: [],
      environment: `Maven 依赖下载失败，检查网络后重试。Maven 不读 HTTPS_PROXY 环境变量，代理要写在 ~/.m2/settings.xml\n${transferError(output)}`,
    };
  }
  if (/release version \d+ not supported|invalid target release/i.test(output)) {
    return {
      results: [],
      environment: `Maven 用的 JDK 版本太低：运行 mvn -v 看它用的是哪个 Java，把 JAVA_HOME 指到 JDK 21 或更高版本`,
    };
  }
  const sources = readSources(target, join(lesson, 'tests'), (file) =>
    /^src\/main\/.*\.java$/.test(file),
  );
  const failure = describeBuildFailure(output, {
    stage,
    display: displayPrefix(target),
    ...sources,
  }) ?? {
    message: 'Maven 打包没有完成，契约测试还没有开始运行',
    expected: '在练习目录运行 mvn -Dmaven.test.skip=true package 能完成',
    actual: mavenErrors(output) || output.trim().split('\n').slice(-6).join('\n'),
  };
  return { results: loadFailure(failure, []) };
}

process.exitCode = mode === 'demo' ? await demo() : await contract();
