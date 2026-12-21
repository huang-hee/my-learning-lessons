import { buildContextMap } from './index.ts';

const contexts = buildContextMap();

console.log('第 1 幕　数据写入范围');
for (const { id, owner, writes } of contexts) {
  console.log(`${id} (${owner || '未指定'}) 写入 ${writes.join('、') || '无'}`);
}

console.log('第 2 幕　接入前置');
for (const { id, dependsOn } of contexts) {
  console.log(`${id} 的接入前置：${dependsOn.join('、') || '无'}`);
}
