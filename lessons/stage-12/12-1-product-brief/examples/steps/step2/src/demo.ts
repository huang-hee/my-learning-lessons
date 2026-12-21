import { buildProductBrief } from './index.ts';

const { name, actors, journeys, slo } = buildProductBrief();

console.log('第 1 幕　产品和角色');
console.log(name);
console.log(actors.join('、') || '尚未填写角色');

console.log('第 2 幕　触发条件和结果');
for (const { id, trigger, outcome, status } of journeys) {
  console.log(`${id} [${status}] ${trigger} → ${outcome}`);
}
if (journeys.length === 0) console.log('尚未填写业务旅程');

console.log('第 3 幕　入口服务目标');
console.log(`可用性 ${slo.availability}%，P95 ${slo.p95Ms}ms`);
