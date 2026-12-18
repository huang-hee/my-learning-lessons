import { readFileSync } from 'node:fs';
import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { isDeepStrictEqual } from 'node:util';
import { classify, type Timing } from './timing.ts';

export function observe(url: URL, ca?: Buffer) {
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1'].includes(url.hostname)
  ) {
    throw new Error('实验只连接本机回环地址');
  }
  const started = performance.now();
  const signal = AbortSignal.timeout(8000);

  return new Promise<{ frames: string[]; timing: Timing }>((resolve, reject) => {
    const onResponse = (response: IncomingMessage) => {
      if (
        response.statusCode !== 200 ||
        response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
          'text/event-stream'
      ) {
        response.resume();
        reject(new Error(`状态 ${response.statusCode}，类型 ${response.headers['content-type']}`));
        return;
      }

      const frames: string[] = [];
      const timing: Timing = {};
      let pending = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => {
        const elapsed = performance.now() - started;
        pending += chunk;
        let boundary = pending.indexOf('\n\n');
        while (boundary !== -1) {
          const frame = pending.slice(0, boundary);
          pending = pending.slice(boundary + 2);
          if (frame.startsWith('data: ') && timing.doneMs === undefined) {
            const value = frame.slice(6);
            frames.push(value);
            if (value === '[DONE]') timing.doneMs = elapsed;
            else timing.firstMs ??= elapsed;
          }
          boundary = pending.indexOf('\n\n');
        }
      });
      response.once('error', reject);
      response.once('end', () => resolve({ frames, timing }));
    };

    const options = { signal, family: 4, agent: false as const };
    const request =
      url.protocol === 'https:'
        ? httpsGet(url, { ...options, ca, rejectUnauthorized: true }, onResponse)
        : httpGet(url, options, onResponse);
    request.once('error', reject);
  });
}

export function printObservation({ frames, timing }: Awaited<ReturnType<typeof observe>>) {
  const ms = (value: number | undefined) =>
    value === undefined ? '未收到' : `${Math.round(value)} ms`;
  const verdict = classify(timing);
  console.log(frames.join(' → '));
  console.log(`首段 ${ms(timing.firstMs)}，[DONE] ${ms(timing.doneMs)}，${verdict}`);
  return verdict;
}

async function compareProxy(direct: string, edge: string, ca: Buffer) {
  const routes = [
    { label: '直连上游 HTTP', url: direct, expected: '逐段到达' },
    { label: 'HTTPS /buffered', url: `${edge}/buffered`, expected: '集中到达', ca },
    { label: 'HTTPS /stream', url: `${edge}/stream`, expected: '逐段到达', ca },
  ];
  const failures: string[] = [];
  let directFrames: string[] | undefined;
  for (const [index, { label, url, ca, expected }] of routes.entries()) {
    console.log(`第 ${index + 1} 幕｜${label}`);
    const observation = await observe(new URL(url), ca);
    const actual = printObservation(observation);
    if (actual !== expected) failures.push(`${label} 期望${expected}，实际${actual}`);

    const { frames } = observation;
    directFrames ??= frames;
    if (
      frames.length !== 3 ||
      frames.at(-1) !== '[DONE]' ||
      !isDeepStrictEqual(frames, directFrames)
    ) {
      failures.push(`${label} 应与直连一样返回两段正文和 [DONE]，收到的事件见上方`);
    }
  }

  if (failures.length) {
    console.error(`代理对照未通过\n${failures.join('\n')}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  const [, , modeOrUrl, firstArg, secondArg, thirdArg] = process.argv;
  try {
    if (modeOrUrl === '--compare' && firstArg && secondArg && thirdArg) {
      await compareProxy(firstArg, secondArg, readFileSync(thirdArg));
    } else if (modeOrUrl && modeOrUrl !== '--compare') {
      printObservation(
        await observe(new URL(modeOrUrl), firstArg ? readFileSync(firstArg) : undefined),
      );
    } else {
      throw new Error(
        '用法：node src/probe.ts URL [CA 文件]，或使用 --compare 直连地址 代理地址 CA文件',
      );
    }
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
