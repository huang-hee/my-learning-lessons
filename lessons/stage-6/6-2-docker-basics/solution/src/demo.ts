import { relay } from './index.ts';
import { runArgs } from './lab.ts';
import { gatewayOptions, policyOptions } from './options.ts';

const run = 'mll-b7-02-0123456789ab';
const gateway = gatewayOptions(run);
const policy = policyOptions(run);
const origin = gateway.environment?.['POLICY_ORIGIN'] ?? 'http://127.0.0.1:8000';
const evidence = 'http://gateway/evidence?library=travel&id=expense-policy&version=2';

console.log('第一幕 · 启动计划（只打印）');
console.log('docker', runArgs(run, gateway).join(' '));
console.log('docker', runArgs(run, policy).join(' '));

console.log('\n第二幕 · 网关转发（模拟制度服务）');
const ok = await relay('GET', new URL(evidence), origin, (url) => {
  console.log('Node 请求', new Request(url).url);
  return Promise.resolve(
    Response.json({
      library: 'travel',
      id: 'expense-policy',
      version: '2',
      nightly_limit_cny: 650,
    }),
  );
});
console.log(ok.status, await ok.text());

console.log('\n第三幕 · 版本不存在与连不上服务（模拟）');
const missing = await relay(
  'GET',
  new URL(evidence.replace('version=2', 'version=99')),
  origin,
  () => Promise.resolve(Response.json({ code: 'POLICY_NOT_FOUND' }, { status: 404 })),
);
const unavailable = await relay('GET', new URL(evidence), origin, () =>
  Promise.reject(new TypeError('连接失败')),
);
console.log(missing.status, await missing.text());
console.log(unavailable.status, await unavailable.text());
