import { createPolicyInbox } from './policy-link.ts';
import { fixture } from './scenarios.ts';
import { decideUpdate } from './update.ts';

const installed = {
  version: '1.9.0',
  platform: 'darwin',
  arch: 'arm64',
  channel: 'stable',
} as const;
console.log('第一幕 · 1.9.0 查看更新源');
for (const [name, label] of [
  ['newer', '1.10.0 同渠道'],
  ['older', '1.8.0 旧版本'],
  ['other-arch', '另一架构'],
  ['other-channel', '另一渠道'],
  ['invalid', '无效版本'],
] as const) {
  const result = decideUpdate(installed, fixture(name));
  console.log(label, '→', result.status);
}

console.log('\n第二幕 · 窗口还没打开，已经收到链接');
const inbox = createPolicyInbox();
console.log(
  '合法入口',
  '→',
  inbox.accept('mll-workbench://policy/travel/expense-policy?version=2'),
);
console.log(
  '错误入口',
  '→',
  inbox.accept('mll-workbench://policy/travel/expense-policy?version=2&open=file:///'),
);
console.log('窗口显示', '→', inbox.current());
