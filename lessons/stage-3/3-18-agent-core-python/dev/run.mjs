import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  displayPrefix,
  loadFailure,
  looksLikeNetworkFailure,
  parseJudgeArgs,
  preparing,
  runAdapter,
  runCommand,
  withRunDir,
} from '../../../../packages/lesson-cli/src/judge-tools.ts';
import { parseJUnitXml } from '../../../../packages/lesson-cli/src/reporters/junit.ts';
import { JudgeEnvironmentError } from '../../../../packages/lesson-cli/src/reporters/types.ts';
import { explainResults, neverReady } from './explain.mjs';
import { isStopped } from './judge-log.mjs';
import { findErrors, findStuckFrame, redact } from './python-traceback.mjs';

// 用法：node run.mjs <服务目录> <契约测试的 cli.ts> <报告路径>

const dev = fileURLToPath(new URL('.', import.meta.url));
const reference = fileURLToPath(new URL('../../../../projects/agent-core/python', import.meta.url));
const inProcessTests = join(reference, 'tests', 'test_event_stream.py');

/**
 * 按课文的步骤分三批，前一批有没满足的要求，后面的就不跑：后面的步骤都建立在前面之上，
 * 任务不会执行时，每条要求都得等到时限才有结果，全部跑完要好几分钟。
 */
const BATCHES = [
  { label: '第 1～3 步', last: 3, files: /^0[0-3]-/ },
  { label: '第 4 步', last: 4, files: /^04-/ },
  { label: '第 5～8 步', last: 8, files: /^0[5-8]-/ },
];

/** 用例名以「第 N 步」开头；起始代码已提供的那些没有，算第 0 步。 */
const stepOf = ({ name }) => Number(/^第 (\d) 步/.exec(name)?.[1] ?? 0);

/**
 * 就绪的上限。依赖已经装好，正常一两秒就能处理请求，第一批等 15 秒就能看出服务启动不了。
 * 第一批跑过以后，服务已经证明能启动，再启动得慢多半是电脑忙，多等一会儿，不错怪练习代码。
 */
const FIRST_STARTUP_SECONDS = 15;
const LATER_STARTUP_SECONDS = 45;

/** 契约测试从 HTTP 很难碰上的三件事，在进程里判。测试函数 → 要求；其余函数留给学习者自己跑。 */
const IN_PROCESS = {
  test_events_written_while_switching_to_live_are_delivered:
    '补发转成实时的那一刻写入的事件不丢、不重',
  test_disconnect_releases_subscription: '客户端断开后，这条连接的订阅随之释放',
  test_shutdown_during_replay_leaves_no_gap: '补发途中服务退出，发出的序号仍连续，重连后补齐',
};
const IN_PROCESS_SUITE = '第 3 步 事件流：进程内检查';

let child;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    interrupted = true;
    child?.kill(signal);
  });
}

await runAdapter(
  process.argv.slice(2),
  (argv) => parseJudgeArgs(argv, [], []),
  ({ target, tests: runner, reportPath }) =>
    withRunDir(reportPath, async (runDir) => ({ results: await judge(target, runner, runDir) })),
);

async function judge(target, runner, runDir) {
  const python = await prepare(target);
  const probe = await probeService(python, target);
  if (probe.stuck !== undefined) return loadFailure(describeStuck(probe), []);

  const files = readdirSync(join(dirname(runner), '..', 'tests')).filter((name) =>
    name.endsWith('.test.ts'),
  );
  const unlisted = files.filter((name) => !BATCHES.some((batch) => batch.files.test(name)));
  if (unlisted.length > 0) throw new Error(`契约测试有没排进批次的文件：${unlisted.join('、')}`);

  const steps = stepsToVerify(target);
  writeConfig(python, target, runDir, steps ? LATER_STARTUP_SECONDS : FIRST_STARTUP_SECONDS);
  if (steps !== undefined) {
    const wanted = files.filter((name) => steps.has(Number(name.slice(0, 2))));
    const results = await runContract(runner, runDir, target, wanted, 'variant');
    return steps.has(3) ? [...results, ...(await runInProcess(python, target, runDir))] : results;
  }

  const results = [];
  for (const [index, batch] of BATCHES.entries()) {
    const names = files.filter((name) => batch.files.test(name));
    if (index === 1 && ['queued', 'not_created'].includes(probe.run)) {
      const waiting = await listContract(runner, runDir, target, files, index);
      return [...results, ...reportIdle(waiting, probe)];
    }
    results.push(...(await runContract(runner, runDir, target, names, `batch-${index}`)));
    // 默认配置就启动不了，别的要求都没有结论
    const notReady = index === 0 ? neverReady(results) : undefined;
    if (notReady !== undefined) return [notReady];
    if (index === 0) {
      writeConfig(python, target, runDir, LATER_STARTUP_SECONDS);
      results.push(...(await runInProcess(python, target, runDir)));
    }

    const reason = whyStop(results, batch, isStopped(runDir));
    if (reason === undefined) continue;
    if (index + 1 < BATCHES.length) {
      results.push(...(await listContract(runner, runDir, target, files, index + 1)));
    }
    return noteNoModel(results, probe).map((result) =>
      result.skipped === true && result.message === undefined
        ? { ...result, message: reason }
        : result,
    );
  }
  return results;
}

/** 这一批之后不再往下跑的原因；可以继续时返回 undefined。 */
function whyStop(results, batch, stopped) {
  if (stopped) return '前面很多要求等到超时还没有结果，判题提前结束，这条没有跑';
  if (results.some((result) => stepOf(result) <= batch.last && !result.passed)) {
    return `${batch.label}还有没满足的要求，先完成它们，这条没有跑`;
  }
  // 第 4 步的文件里带着几条第 5 步的要求。一条都没满足，说明工具调用还没走通，后面多半都要等到超时
  const next = results.filter((result) => stepOf(result) === batch.last + 1);
  return next.length === 0 || next.some(({ passed }) => passed)
    ? undefined
    : `第 ${batch.last + 1} 步已经跑过的 ${next.length} 条一条都没满足，先让它们至少满足一条，这条没有跑`;
}

/**
 * check:lessons 把参考答案改错一处、放在仓库外判。认出是 wrong/cases.json 里的哪一份，
 * 只跑它声明的那几步：每一份都从头跑，整节课要多花好几分钟。学习者的目录不会走到这里。
 */
function stepsToVerify(target) {
  if (displayPrefix(target) !== '') return undefined;
  const { cases } = JSON.parse(readFileSync(join(dev, '..', 'wrong', 'cases.json'), 'utf8'));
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

/** 装好依赖，返回虚拟环境里的解释器。直接用它启动服务，每次启动省去 uv 的检查。 */
async function prepare(target) {
  const sync = () =>
    runCommand(['uv', 'sync', '--locked'], { cwd: target, env: process.env, timeoutMs: 600_000 });
  const { code, output } = existsSync(join(target, '.venv'))
    ? await sync()
    : await preparing('正在安装 Python 依赖，只有第一次需要，不计入判题限时……', sync);
  if (code !== 0) {
    const tail = redact(output.trim().split('\n').slice(-6).join('\n'));
    if (/lockfile .*needs to be updated/i.test(output)) {
      throw new JudgeEnvironmentError(
        `pyproject.toml 和 uv.lock 对不上。改过依赖后，在练习目录运行一次 uv lock，再判题。\n${tail}`,
      );
    }
    throw new JudgeEnvironmentError(
      looksLikeNetworkFailure(output) || /failed to (?:fetch|download)|error sending/i.test(output)
        ? `安装 Python 依赖时网络出错，检查网络和代理后重试。\n${tail}`
        : `在练习目录运行 uv sync --locked 没有成功。\n${tail}`,
    );
  }
  const located = await runCommand(
    ['uv', 'run', '--no-sync', 'python', '-c', 'import sys; print(sys.executable)'],
    { cwd: target, env: process.env, timeoutMs: 60_000 },
  );
  const python = located.output.trim().split('\n').at(-1);
  if (located.code !== 0 || !existsSync(python)) {
    throw new JudgeEnvironmentError(
      `找不到虚拟环境里的 Python。\n${redact(located.output.trim())}`,
    );
  }
  return python;
}

/**
 * 先在进程里看一眼任务会不会执行，见 probe.py。代码加载不了、进程中途退出时不在这里报：
 * 契约测试启动服务时会碰上同一个问题，由它说明。
 */
async function probeService(python, target) {
  // 和契约测试一样不带代理变量：没关掉 HTTPX 的 trust_env，要由检查代理的那条要求指出来
  const env = Object.entries(process.env).filter(
    ([name]) => !/^(?:HTTPS?|ALL|NO)_PROXY$/i.test(name),
  );
  const { output } = await runCommand([python, join(dev, 'probe.py')], {
    cwd: target,
    env: { ...Object.fromEntries(env), PYTHONPATH: target },
    timeoutMs: 30_000,
  });
  const last = output.trim().split('\n').at(-1) ?? '';
  if (last.startsWith('{"run":')) return JSON.parse(last);
  process.stderr.write(redact(output));
  return { stuck: findStuckFrame(output, target) };
}

function describeStuck({ stuck }) {
  return {
    message: '你的代码卡住了：发起一个任务后，有一段同步代码一直没有返回，事件循环被它占着',
    expected: '等待都用 await，同步代码很快返回',
    actual: `停在：${stuck}`,
  };
}

/** 任务没请求模型就完成了：这时会话空闲得太早，先没满足的往往是前面几步里要求「任务还在执行」的那几条。 */
function noteNoModel(results, probe) {
  if (probe.run !== 'no_model') return results;
  return results.map((result) =>
    result.passed || result.skipped || stepOf(result) < 2
      ? result
      : {
          ...result,
          message: `${result.message ?? ''}\n先看第 4 步：发起的任务没有请求模型就成了 completed，_request_model 要真的向模型服务发请求。`,
        },
  );
}

/** 契约测试读的启动说明：经 serve.mjs 启动，没满足的要求才能附上服务端的异常。 */
function writeConfig(python, target, runDir, startupSeconds) {
  const config = JSON.parse(readFileSync(join(target, 'agent-core.json'), 'utf8'));
  writeFileSync(
    join(runDir, 'agent-core.json'),
    JSON.stringify({
      ...config,
      start: [
        ...[process.execPath, join(dev, 'serve.mjs')],
        // 到时限之前 3 秒，还没就绪的服务写下停在哪一行
        ...[python, join(dev, 'startup.py'), String(startupSeconds - 3)],
      ],
      cwd: target,
      startupTimeoutMs: startupSeconds * 1000,
    }),
  );
}

/** 跑一批契约测试。用例大部分时间在等定时器，同时跑 4 个文件；不设时按 CPU 核数，十几个服务会一起启动。 */
async function runContract(runner, runDir, target, files, name) {
  return explainResults(await runVitest(runner, runDir, target, files, name), runDir, target);
}

async function runVitest(runner, runDir, target, files, name, options = []) {
  const part = join(runDir, `${name}.xml`);
  const args = [
    ...[runner, '--target', runDir, '--junit', part, '--'],
    ...files.map((file) => `tests/${file}`),
    ...['--maxWorkers=4', `--config=${join(dev, 'contract.config.mjs')}`],
    ...[`--reporter=${join(dev, 'contract-reporter.mjs')}`, ...options],
  ];
  child = spawn(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, MLL_JUDGE_DIR: runDir, PYTHONPATH: target },
  });
  await once(child, 'close');
  child = undefined;
  if (interrupted || !existsSync(part)) throw new Error('契约测试没有跑完');
  return parseJUnitXml(readFileSync(part, 'utf8'));
}

/** 列出第 from 批起的全部要求，不运行：名字匹配不到任何用例，每条都标成跳过。 */
function listContract(runner, runDir, target, files, from) {
  const names = files.filter((name) => BATCHES.slice(from).some((batch) => batch.files.test(name)));
  return runVitest(runner, runDir, target, names, 'waiting', ['--testNamePattern=(?!)']);
}

/** 任务不会执行：第 4 步的第一条记为没满足，其余的都没有跑。 */
function reportIdle(waiting, probe) {
  const [first, ...rest] = waiting;
  const failure =
    probe.run === 'queued'
      ? {
          message:
            '任务创建后仍是 queued，没有开始执行：第 4 步的 start 要把 _execute 登记到 ActiveRuns',
          expected: '创建后 5 秒内开始执行，离开 queued',
          actual: '一直是 queued',
        }
      : {
          message: '发起任务没有成功，后面的步骤都要先有任务',
          expected: 'POST /v1/runs 返回 201',
          actual: redact(probe.reason),
        };
  return [
    { name: first.name, passed: false, ...failure },
    ...rest.map((result) => ({
      ...result,
      message: '还没有任务会开始执行，这条要等第 4 步的第一条要求满足后才跑',
    })),
  ];
}

async function runInProcess(python, target, runDir) {
  const config = join(runDir, 'pytest.ini');
  // 用判题自己的配置：学习者的 pyproject.toml 可能改过，测试文件也用参考实现里的那一份
  writeFileSync(config, '[pytest]\nasyncio_mode = auto\ntimeout = 60\n');
  const part = join(runDir, 'in-process.xml');
  const { output } = await runCommand(
    [
      ...[python, '-m', 'pytest', '-c', config, '--rootdir', runDir, '--import-mode=importlib'],
      ...['-p', 'no:cacheprovider', '--basetemp', join(runDir, 'tmp'), '--tb=native', '-q'],
      ...[
        '--junitxml',
        part,
        ...Object.keys(IN_PROCESS).map((name) => `${inProcessTests}::${name}`),
      ],
    ],
    { cwd: target, env: { ...process.env, PYTHONPATH: target }, timeoutMs: 120_000 },
  );
  process.stderr.write(output);
  const byName = new Map(
    existsSync(part)
      ? parseJUnitXml(readFileSync(part, 'utf8')).map((result) => [result.name, result])
      : [],
  );
  return Object.entries(IN_PROCESS).map(([test, requirement]) => {
    const name = `${IN_PROCESS_SUITE} > ${requirement}`;
    const result = byName.get(test);
    if (result === undefined) {
      const reason = output.trim().split('\n').slice(-3).join('\n');
      return { name, passed: false, message: `进程内的测试没有跑完\n${redact(reason)}` };
    }
    return { ...result, name, ...locate(result, target) };
  });
}

/** 学习者的代码抛出异常时，说明里加上是哪一行。断言没过的已经写明期望和实际。 */
function locate({ passed, expected, stack }, target) {
  if (passed || expected !== undefined || stack === undefined) return {};
  const error = findErrors(stack, target).findLast(({ frame }) => frame !== undefined);
  return error === undefined
    ? {}
    : {
        message: `你的代码抛出了异常：${error.headline}`,
        actual: `位置：${error.frame}`,
        expected: '处理事件流的过程中不抛异常',
        // 判题工具从这里找出错的位置，只留学习者自己的那一帧
        stack: `${error.headline}\n${error.source}`,
      };
}
