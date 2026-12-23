import { readFileSync } from 'node:fs';
import { describeFailure } from '../reporters/junit.ts';
import type { CaseResult } from '../reporters/types.ts';
import { splitUnsupported } from '../reporters/unsupported.ts';
import type { ProgressEvent } from './write.ts';

/** 判题超时后，从进展记录里读出已经有的结果、卡在哪一条。 */

export interface Stuck {
  name: string;
  /** 是第几条，从 1 数 */
  index: number;
  /** 跑了多久还没有结果 */
  elapsedMs?: number;
}

export interface Progress {
  results: CaseResult[];
  stuck: Stuck[];
  /** 还没开始跑用例时停在哪一步 */
  phase?: string;
  /** 还没开始、说不出里面有哪些要求的测试文件数 */
  unopenedFiles: number;
}

const NOT_REACHED = '判题的时间用完了，没有轮到这一条';

function toResult(event: Extract<ProgressEvent, { type: 'case' }>): CaseResult {
  const { name, state, message = '', body = '' } = event;
  if (state === 'passed') return { name, passed: true };
  if (state === 'failed') return { name, passed: false, ...describeFailure(message, body) };
  const unsupported = splitUnsupported(message);
  return unsupported === undefined
    ? { name, passed: false, skipped: true }
    : { name, passed: true, unsupported };
}

function parse(text: string): ProgressEvent[] {
  return text.split('\n').flatMap((line) => {
    try {
      return line === '' ? [] : [JSON.parse(line) as ProgressEvent];
    } catch {
      // 进程被强制结束时，最后一行可能没写完
      return [];
    }
  });
}

export function parseProgress(text: string, now: number): Progress {
  const found = new Map<string, CaseResult | undefined>();
  const started = new Map<string, number | undefined>();
  let phase: string | undefined;
  let files = 0;
  let opened = 0;
  for (const event of parse(text)) {
    switch (event.type) {
      case 'phase':
        phase = event.text;
        break;
      case 'files':
        files += event.count;
        break;
      case 'list':
        opened += 1;
        for (const name of event.names) if (!found.has(name)) found.set(name, undefined);
        break;
      case 'start':
        if (!found.has(event.name)) found.set(event.name, undefined);
        started.set(event.name, event.at);
        break;
      case 'case':
        found.set(event.name, toResult(event));
        started.delete(event.name);
        break;
      case 'result':
        found.set(event.result.name, event.result);
        started.delete(event.result.name);
        break;
      case 'snapshot':
        found.clear();
        started.clear();
        for (const result of event.results) found.set(result.name, result);
        if (event.running !== undefined) started.set(event.running, undefined);
        break;
    }
  }
  const names = [...found.keys()];
  const stuck = [...started].map(([name, at]): Stuck => ({
    name,
    index: names.indexOf(name) + 1,
    ...(at === undefined ? {} : { elapsedMs: now - at }),
  }));
  const results = [...found].map(([name, result]): CaseResult => {
    const running = stuck.find((item) => item.name === name);
    if (running !== undefined) return stuckResult(running);
    return result ?? { name, passed: false, skipped: true, message: NOT_REACHED };
  });
  return {
    results,
    stuck,
    unopenedFiles: Math.max(0, files - opened),
    ...(phase === undefined || found.size > 0 ? {} : { phase }),
  };
}

function stuckResult({ name, elapsedMs }: Stuck): CaseResult {
  const time =
    elapsedMs === undefined ? '' : `跑了 ${Math.max(1, Math.round(elapsedMs / 1000))} 秒`;
  return {
    name,
    passed: false,
    message: `判题的时间用完时，正卡在这一条：代码里可能有死循环，或者在等一个不会来的结果`,
    expected: '在限时内有结果',
    actual: `${time}还没有结束`,
  };
}

export function readProgress(path: string, now = Date.now()): Progress {
  let text = '';
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    // 判题还没走到会写记录的地方
  }
  return parseProgress(text, now);
}
