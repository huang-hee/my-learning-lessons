import { diagnose } from './index.ts';
import type { Observation } from './index.ts';

const target = { address: '127.0.0.1', port: 43100 };
const ready: Observation = {
  processRunning: true,
  target,
  listener: target,
  dns: [target.address],
  tcp: 'connected',
  http: {
    status: 200,
    body: { libraryId: 'travel', documentId: 'expense-policy', version: 2, nightlyLimitCny: 650 },
  },
};
const scenes = [
  ['1. 进程已经退出', { processRunning: false, listener: null, dns: null, tcp: null, http: null }],
  ['2. 进程仍在，目标端口没有监听', { listener: null, tcp: null, http: null }],
  ['3. 域名拼错，DNS 返回 NXDOMAIN', { dns: 'nxdomain', tcp: null, http: null }],
  ['4. 有监听记录，复查时 TCP 连接被拒绝', { tcp: 'refused', http: null }],
  ['5. TCP 已连接，接口返回 503', { http: { status: 503, body: { code: 'POLICY_UNAVAILABLE' } } }],
  [
    '6. HTTP 200，正文仍是旧版',
    {
      http: {
        status: 200,
        body: {
          libraryId: 'travel',
          documentId: 'expense-policy',
          version: 1,
          nightlyLimitCny: 500,
        },
      },
    },
  ],
  ['7. 修复后重查同一目标', {}],
] satisfies [string, Partial<Observation>][];

for (const [title, changes] of scenes) {
  console.log(title);
  console.log(JSON.stringify(diagnose({ ...ready, ...changes })));
}
