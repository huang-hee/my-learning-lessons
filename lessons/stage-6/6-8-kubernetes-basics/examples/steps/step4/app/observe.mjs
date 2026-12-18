import { setTimeout as delay } from 'node:timers/promises';

const url = 'http://travel-policy/policy';
const seconds = Number(process.argv[2] ?? '30');

if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 120) {
  throw new Error('观测时长须为 1 到 120 秒');
}

const startedAt = performance.now();
const versions = new Map();
let failures = 0;

while (performance.now() - startedAt < seconds * 1000) {
  const elapsedSeconds = Math.round((performance.now() - startedAt) / 1000);
  try {
    const response = await fetch(url, {
      headers: { connection: 'close' },
      signal: AbortSignal.timeout(2000),
    });
    const body = await response.json();
    console.log(
      `${elapsedSeconds}s HTTP ${response.status} release=${body.release} pod=${body.pod}`,
    );
    if (response.ok) {
      versions.set(body.release, (versions.get(body.release) ?? 0) + 1);
    } else {
      failures += 1;
    }
  } catch {
    failures += 1;
    console.log(`${elapsedSeconds}s 请求失败（连接、超时或响应无法解析）`);
  }
  await delay(1000);
}

console.log(
  JSON.stringify({ seconds, successfulByRelease: Object.fromEntries(versions), failures }),
);
