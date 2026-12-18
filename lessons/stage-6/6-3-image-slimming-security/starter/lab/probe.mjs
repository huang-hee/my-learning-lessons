import { existsSync, readFileSync } from 'node:fs';

async function get(path) {
  const response = await fetch(`http://127.0.0.1:8080${path}`, {
    signal: AbortSignal.timeout(1000),
  });
  return { status: response.status, body: await response.text() };
}

// /proc/1/status 对应本实验容器内的 Node 服务。Uid 的第二列是有效 UID。
const status = readFileSync('/proc/1/status', 'utf8');
const uid = status.match(/^Uid:\s+\d+\s+(\d+)\s/m)?.[1];
if (uid === undefined) throw new Error('读不到服务进程的有效 UID');

console.log(
  JSON.stringify({
    effectiveUid: Number(uid),
    buildInputsPresent: ['build-policy.mjs', 'policy-versions.json'].some((file) =>
      existsSync(`/app/${file}`),
    ),
    policy: await get('/policy'),
    missing: await get('/missing'),
  }),
);
