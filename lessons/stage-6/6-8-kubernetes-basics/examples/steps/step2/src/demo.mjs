import { readFileSync } from 'node:fs';
import { respond } from '../app/response.mjs';

const deployment = JSON.parse(
  readFileSync(new URL('../k8s/deployment.json', import.meta.url), 'utf8'),
);
const service = JSON.parse(readFileSync(new URL('../k8s/service.json', import.meta.url), 'utf8'));
const { spec } = deployment;
const [container] = spec.template.spec.containers;

console.log('第 1 幕 · 从实际清单读取请求路径');
console.log(`副本数 ${spec.replicas}，Pod 标签 ${JSON.stringify(spec.template.metadata.labels)}`);
console.log(
  `Service 选择 ${JSON.stringify(service.spec.selector)}，端口 ${service.spec.ports[0].port} → ${service.spec.ports[0].targetPort}`,
);

console.log('\n第 2 幕 · 直接调用容器实际使用的 HTTP 响应逻辑');
const pod = '本地样例';
for (const [release, elapsedMs] of [
  ['v1', 0],
  ['v1', 6000],
  ['bad', 6000],
]) {
  const state = { pod, release, elapsedMs };
  const result = ['/healthz', '/readyz', '/policy'].map(
    (path) => `${path} ${respond(path, state).status}`,
  );
  console.log(`${release}，启动后 ${elapsedMs} ms：${result.join('，')}`);
}

console.log('\n第 3 幕 · 从实际清单读取换版条件');
console.log(
  JSON.stringify({
    readiness: container.readinessProbe?.httpGet.path ?? null,
    liveness: container.livenessProbe?.httpGet.path ?? null,
    rollout: spec.strategy?.rollingUpdate ?? null,
    minReadySeconds: spec.minReadySeconds ?? null,
    progressDeadlineSeconds: spec.progressDeadlineSeconds ?? null,
    revisionHistoryLimit: spec.revisionHistoryLimit,
  }),
);
