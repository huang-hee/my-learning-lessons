import { isStopped, readRecords } from './judge-log.mjs';

/** 一条要求最多附几行服务端输出 */
const MAX_LINES = 6;
/** 服务的输出经过管道，可能比响应晚一点写进记录 */
const LOG_DELAY_MS = 100;

const UNFINISHED = /课文第 \d 步：实现 \w+/;
const STILL_QUEUED = /仍是 queued/;
const CONNECTION_LOST =
  /fetch failed|other side closed|terminated|ECONNRE|socket hang up|事件流就?被?(?:关闭|断开)|事件流在/;
/** 任务一直停在 queued 的说明，neverExecuted 也靠它认出这些要求 */
const NOT_EXECUTED = '任务创建以后一直是 queued，没有开始执行。';
export const PORT_TAKEN = '端口已被占用';
const NOT_READY = '被测服务没有就绪：';

const REASONS = {
  stopped: '前面很多要求等到超时还没有结果，判题提前结束，这条没有跑',
  notStarted: '你的服务没有启动起来，这条没有跑',
  notExecuted: '任务创建以后一直没有开始执行，这条要等任务能执行以后再判',
};

/** 执行器那一组大半都因为任务没有执行而没满足 */
export function neverExecuted(results) {
  const executor = executorResults(results);
  const queued = executor.filter(
    ({ message }) => message?.startsWith(NOT_EXECUTED) || STILL_QUEUED.test(message),
  );
  return queued.length > executor.length / 2;
}

function executorResults(results) {
  return results.filter(({ name }) => name.startsWith('第 4 步'));
}

/** 没有跑的批次，每条都写上原因 */
export function explainSkipped(results, reason) {
  return results.map(({ name }) => ({
    name,
    passed: false,
    skipped: true,
    message: REASONS[reason],
  }));
}

/**
 * 把契约测试的说明换成针对练习代码的：服务起不来、中途退出、还没实现，或者附上服务端的报错。
 * earlier 是前面几批的结果，用来分辨任务是都不执行，还是只有一部分没执行。
 */
export function explainResults(results, runDir, earlier = []) {
  const records = readRecords(runDir);
  const files = new Map(
    records
      .filter(({ file, worker }) => file !== undefined && worker !== undefined)
      .map(({ worker, file }) => [worker, file]),
  );
  const services = records
    .filter(({ service }) => service !== undefined)
    .map((entry) => ({ ...entry, file: files.get(entry.worker) }));
  const cases = new Map(
    records.filter(({ name }) => name !== undefined).map((entry) => [entry.name, entry]),
  );
  const stopped = isStopped(runDir);
  const signal = services.findLast(({ exit }) => (exit?.signal ?? null) !== null)?.exit.signal;
  const soFar = [...earlier, ...results];
  const othersRun = executorResults(soFar).length > 0 && !neverExecuted(soFar);

  const explain = (result) => {
    if (result.passed) return result;
    const testCase = cases.get(result.name);
    if (result.skipped === true) return explainNotRun(result, testCase, stopped);
    const text = [result.message, result.expected, result.actual, result.stack].join('\n');
    const notReady = [result.message, result.actual, result.stack].find((part) =>
      part?.includes(NOT_READY),
    );
    if (notReady !== undefined) return explainNotReady(result, notReady);
    const unfinished = UNFINISHED.exec(text)?.[0];
    if (unfinished !== undefined) {
      return { name: result.name, passed: false, message: `走到了还没写的函数（${unfinished}）` };
    }
    if (testCase === undefined) return result;

    const own = services.filter(({ file }) => file === testCase.file);
    const exit = own.findLast(({ exit, at }) => exit && at <= testCase.end + LOG_DELAY_MS);
    if (exit !== undefined && CONNECTION_LOST.test(text)) {
      return { name: result.name, passed: false, message: describeExit(exit, own, cases) };
    }
    if (STILL_QUEUED.test(result.message)) {
      const hint = othersRun
        ? '别的任务能执行，多半是前面的任务没结束时，后面的被挡住了：检查有没有拿着一把锁跑完整个任务，或者限制了同时执行的个数。'
        : '检查 create_run 有没有调用 spawn_run，start_run 有没有写好（课文第 3 步）。';
      const message = `${NOT_EXECUTED}\n${hint}`;
      return withServerErrors({ name: result.name, passed: false, message }, own, testCase);
    }
    return withServerErrors(result, own, testCase, text.includes('llm_error'));
  };
  return results.map((result) => nameSignal(explain(result), signal));
}

/** 服务被信号结束时，serve.mjs 的退出码是 128，说明里换成那个信号 */
function nameSignal(result, signal) {
  if (signal === undefined || result.passed) return result;
  const named = Object.entries(result).map(([key, value]) => [
    key,
    typeof value === 'string' ? value.replaceAll('退出码 128', `信号 ${signal}`) : value,
  ]);
  return Object.fromEntries(named);
}

function explainNotRun(result, testCase, stopped) {
  // 契约测试自己写明不跑的：Windows 没有对应的信号。不是没满足，也没有可改的
  if (testCase?.mode === 'skip') {
    return { name: `${result.name}（这个系统上不检查）`, passed: true, unchecked: true };
  }
  return { ...result, message: REASONS[stopped ? 'stopped' : 'notStarted'] };
}

/** 服务没有就绪：去掉判题自己的启动命令和临时路径，说明是练习的服务没有启动 */
function explainNotReady(result, text) {
  const [, reason, output] =
    /被测服务没有就绪：([^\n]*)\n启动命令：.*?（端口 \d+）\n服务输出：\n([\s\S]*)/.exec(text) ?? [];
  if (reason === undefined) return result;
  const lines = clean(output.split(/\n\s*(?:❯ |at \S|Caused by)/)[0]);
  const alive = /^(\d+) 毫秒内 .* 没有返回 200/.exec(reason);
  const taken = output.includes(PORT_TAKEN);
  const [message, ...hints] =
    alive !== null && !reason.includes('最后一次')
      ? [
          `你的服务进程还活着，但在 ${Number(alive[1]) / 1000} 秒内没有开始监听 127.0.0.1 上 PORT 指定的端口。`,
          '最常见的两种原因：',
          '1. 端口写死了，或者没有读环境变量 HOST、PORT；',
          '2. 开始监听之前卡住了，比如 recover 里有停不下来的循环。',
        ]
      : taken
        ? [
            '你的服务没有启动起来：它要用的端口已被占用。',
            '判题每次通过环境变量 PORT 指定一个空闲端口，检查端口是不是写死了。',
          ]
        : [`你的服务没有启动起来：${reason.replace('，信号 无', '').replace('退出码 无，', '')}`];
  return {
    name: result.name,
    passed: false,
    ...(result.loadFailed === true ? { loadFailed: true } : {}),
    message: [message, ...hints].join('\n'),
    expected: `启动后监听环境变量 HOST、PORT 指定的地址，GET /healthz 返回 200`,
    actual: ['服务的输出：', ...(lines.length === 0 ? ['（没有输出）'] : lines)].join('\n'),
  };
}

/** 服务没有收到信号就退出了：说明退出码、当时在跑哪一条、退出前最后写了什么 */
function describeExit(exit, own, cases) {
  const { code, signal } = exit.exit;
  const running = [...cases.values()].findLast(
    ({ file, start }) => file === exit.file && start <= exit.at,
  );
  const lines = own
    .filter((entry) => entry.service === exit.service && entry.line !== undefined)
    .map(({ line }) => line);
  // 有 panic 时从它开始，没有时取最后几行
  const panic = lines.findLastIndex((line) => / panicked at |has overflowed its stack/.test(line));
  const tail = clean((panic === -1 ? lines : lines.slice(panic)).join('\n')).slice(
    ...(panic === -1 ? [-MAX_LINES] : [0, MAX_LINES]),
  );
  return [
    `你的服务在判题过程中退出了（${signal === null ? `退出码 ${code}` : `信号 ${signal}`}），后面的请求都连不上。`,
    ...(running === undefined ? [] : [`退出时正在跑：${running.name}`]),
    '退出前最后的标准错误：',
    ...tail.map((line) => `  ${line}`),
    ...(panic === -1 && code !== null ? ['没有 panic，检查是不是调用了 std::process::exit。'] : []),
  ].join('\n');
}

/** 把用例运行期间服务端的报错附到说明里 */
function withServerErrors(result, own, { start, end }, withModel) {
  const lines = serverErrors(
    own.filter(({ at, line }) => line !== undefined && at >= start && at <= end + LOG_DELAY_MS),
    withModel,
  );
  if (lines.length === 0) return result;
  return {
    ...result,
    message: [
      result.message?.trim() || '结果和期望的不一样。',
      '这条用例运行期间，服务端的报错：',
      ...lines.map((line) => `  ${line}`),
    ].join('\n'),
  };
}

/** 每条用例结束后，契约测试会取消它留下的任务，这时走到 cancel 不是用例没满足的原因 */
const CLEANUP = /^还没实现：.*实现 cancel$/;

function serverErrors(log, withModel) {
  const kept = [];
  let panicking = false;
  for (const { line } of log) {
    if (CLEANUP.test(line)) continue;
    if (/ panicked at /.test(line)) panicking = true;
    else if (line.trim() === '' || /^(note: |stack backtrace:|服务内部错误|还没实现)/.test(line)) {
      panicking = false;
    }
    if (
      panicking ||
      /^(服务内部错误|还没实现)/.test(line) ||
      (withModel && /^(请求模型失败|读取模型的流失败)/.test(line))
    ) {
      kept.push(line);
    }
  }
  return clean(kept.join('\n')).slice(-MAX_LINES);
}

/** 去掉空行、重复的行和每次都不同的线程、任务编号 */
function clean(text) {
  const lines = text
    .split('\n')
    .map((line) =>
      line
        .trimEnd()
        .replace(/^(\s*thread '[^']*') \(\d+\)/, '$1')
        .replace(/\btask \d+/, 'task'),
    )
    .filter((line) => line.trim() !== '' && !line.startsWith('note: '));
  return [...new Set(lines)];
}
