import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRecords } from './judge-log.mjs';
import { displayPath, findErrors, findStuckFrame, redact } from './python-traceback.mjs';
import { readable } from './readable.mjs';

/** 一条要求最多附几个服务端的异常、几行输出 */
const MAX_ERRORS = 3;
const MAX_LINES = 6;
/** 服务的输出经过管道，可能比响应晚一点写进记录 */
const LOG_DELAY_MS = 100;
/** 契约测试说明服务没启动起来、中途退出时的开头，判题命令也按它们识别，不能改 */
const NOT_READY = '被测服务没有就绪：';
const EXITED = '你的服务在判题过程中退出了（';
const START_COMMAND = 'uv run --env-file demo.env python -m agent_core';
/** startup.py 到时间写下的调用栈 */
const DUMP_LINE =
  /^(?:Timeout \(\d.*\)!|(?:Current thread|Thread|Stack) .*\(most recent call first\):|\s*File ".*", line \d+ in .*)$/;

/** 契约测试不知道服务是用什么写的，这里补上 Python 才有的线索：异常的位置、卡在哪一行 */
export function explainResults(results, runDir, target) {
  const records = readRecords(runDir);
  const files = new Map(
    records.filter(({ file }) => file !== undefined).map(({ worker, file }) => [worker, file]),
  );
  const services = records
    .filter(({ service }) => service !== undefined)
    .map((entry) => ({ ...entry, file: files.get(entry.worker) }));
  const cases = new Map(
    records.filter(({ name }) => name !== undefined).map((entry) => [entry.name, entry]),
  );

  return results.map((result) => {
    if (result.passed || result.skipped === true) return result;
    const text = [result.message, result.actual, result.stack].join('\n');
    if (text.includes(NOT_READY)) return explainNotReady(result, text, target);
    if (result.message?.startsWith(EXITED)) {
      return { ...result, message: `${withoutDump(result.message)}${exitCalls(target)}` };
    }
    const testCase = cases.get(result.name);
    if (testCase === undefined) return readable(result);
    const own = services.filter(({ file }) => file === testCase.file);
    return withServerErrors(readable(result), own, testCase, target);
  });
}

/**
 * 第一批几个测试文件都没等到服务就绪时，返回其中一份说明：原因都一样，只是端口不同。
 * 端口写死时，先启动的那个占住端口却没人来连，后面几个说端口被占用，后一种说得更准。
 */
export function neverReady(results) {
  const failures = results.filter(
    ({ loadFailed, message }) => loadFailed === true && message?.startsWith(NOT_READY) === true,
  );
  if (failures.length < 3) return undefined;
  return failures.find(({ message }) => message.includes('说端口被占用')) ?? failures[0];
}

/** 服务没有启动起来：说明原因照用契约测试的，去掉判题自己的启动命令和临时路径，加上位置 */
function explainNotReady(result, text, target) {
  const [, reason, output] =
    /被测服务没有就绪：([^\n]*)\n启动命令：[^\n]*\n服务输出：\n([\s\S]*)/.exec(text) ?? [];
  if (reason === undefined) return result;
  const said = output.split(/\n\s*(?:❯ |at \S|Caused by|(?:Error: )?被测服务没有就绪)/)[0];
  const error = findErrors(said, target).findLast(({ frame }) => frame !== undefined);
  // 事件循环空闲时，最近的一帧是它在等网络；这时调用栈说不出卡在哪个 await
  const idle = /most recent call first\):\n\s*File "[^"]*(?:selectors|asyncio[^"]*)\.py"/.test(
    said,
  );
  const stuck = idle ? undefined : findStuckFrame(said, target);
  const [note, place] =
    error !== undefined
      ? ['启动时抛出了异常', `${error.headline}\n位置：${error.frame}`]
      : stuck !== undefined
        ? ['启动时卡住了，有一段同步代码一直没有返回', `停在：${stuck}`]
        : [shorten(reason), `服务的输出：\n${lastLines(said)}`];
  const exits = error === undefined && /退出码/.test(reason) ? exitCalls(target) : '';
  return {
    name: result.name,
    passed: false,
    ...(result.loadFailed === true ? { loadFailed: true } : {}),
    message: `${NOT_READY}${note}${exits}`,
    expected: `服务能启动，就绪检查返回 200。在练习目录运行 ${START_COMMAND} 可以自己试`,
    actual: place,
  };
}

/** 判题已经把就绪的时限定短了，不用建议改 agent-core.json */
function shorten(reason) {
  return reason
    .replace(/(\d+)000 毫秒/, '$1 秒')
    .replace(/确实是启动慢时，在 agent-core\.json 里调大 startupTimeoutMs$/, '');
}

/** os._exit 不留下调用栈，只能从源码里找 */
function exitCalls(target) {
  const places = readdirSync(join(target, 'agent_core'), { recursive: true })
    .filter((file) => file.endsWith('.py') && file !== '__main__.py')
    .toSorted()
    .flatMap((file) => {
      const path = join(target, 'agent_core', file);
      return readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, index) =>
          /^[^#]*\b(?:os\._exit|os\.abort|os\.kill|sys\.exit|SystemExit)\(/.test(line)
            ? [`${displayPath(target, path)} 第 ${index + 1} 行`]
            : [],
        );
    });
  return places.length === 0 ? '' : `\n代码里会结束进程的地方：${places.join('、')}`;
}

/** 把用例运行期间服务端抛出的异常附到说明里 */
function withServerErrors(result, own, { start, end }, target) {
  // 同一时间有几个服务在运行，各自的输出分开看
  const outputs = new Map();
  for (const { service, at, line } of own) {
    if (at < start || at > end + LOG_DELAY_MS) continue;
    outputs.set(service, `${outputs.get(service) ?? ''}${line}\n`);
  }
  const errors = [...outputs.values()]
    .flatMap((text) => findErrors(text, target))
    // 栈里没有练习目录的帧，多半是连接断开这类框架自己处理的情况
    .filter(({ frame }) => frame !== undefined);
  if (errors.length === 0) return result;
  const lines = errors.map(({ headline, frame }) => `  ${headline}\n    位置：${frame}`);
  const last = errors.at(-1);
  return {
    ...result,
    message: [
      ...(result.message?.trim() ? [result.message.trim()] : []),
      '这条用例运行期间，服务端抛出了异常：',
      ...[...new Set(lines)].slice(-MAX_ERRORS),
    ].join('\n'),
    // 判题工具从堆栈里找出错的位置，把服务端的那一帧放在最前面
    stack: [last.headline, last.source, result.stack ?? ''].join('\n'),
  };
}

function withoutDump(text) {
  return text
    .split('\n')
    .filter((line) => !DUMP_LINE.test(line.replace(/^ {2}/, '')))
    .join('\n');
}

function lastLines(output) {
  const lines = withoutDump(redact(output))
    .split('\n')
    .filter((line) => line.trim() !== '');
  return lines.length === 0 ? '（没有输出）' : lines.slice(-MAX_LINES).join('\n');
}
