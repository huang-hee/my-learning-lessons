import { test } from 'vitest';
import type { PolicyRoute } from '../solution/src/policy-link.ts';
import { compare, createLinkInbox, outcome, parsePolicyLink } from './support.ts';

const base = 'mll-workbench://policy/travel/expense-policy';

test('链接只能打开制度的某一版，多带参数、换动作或不规范的写法都不认', async () => {
  for (const [link, route] of [
    [`${base}?version=2`, { kbId: 'travel', docId: 'expense-policy', version: 2 }],
    [`${base}?version=12`, { kbId: 'travel', docId: 'expense-policy', version: 12 }],
    [
      'mll-workbench://policy/finance/meal-allowance?version=1',
      { kbId: 'finance', docId: 'meal-allowance', version: 1 },
    ],
  ] as const) {
    compare(await outcome(() => parsePolicyLink(link)), route, `打开 ${link}`);
  }
  for (const raw of [
    undefined,
    null,
    { toString: () => `${base}?version=2` },
    '',
    'https://policy/travel/expense-policy?version=2',
    'mll-workbench://approve/travel/expense-policy?version=2',
    'mll-workbench://policy.example/travel/expense-policy?version=2',
    'mll-workbench://user@policy/travel/expense-policy?version=2',
    'mll-workbench://policy/travel/../finance/salary?version=2',
    'mll-workbench://policy/travel/%2e%2e/salary?version=2',
    'mll-workbench://policy/travel/expense-policy/edit?version=2',
    'mll-workbench://policy/__proto__/expense-policy?version=2',
    base,
    `${base}?version=0`,
    `${base}?version=02`,
    `${base}?version=2.5`,
    `${base}?version=latest`,
    `${base}?version=%32`,
    `${base}?version=99999999999999999999`,
    `${base}?version=2&version=3`,
    `${base}?version=2&approve=1`,
    `${base}?approve=1&version=2`,
    `${base}?version=2#edit`,
    `${base}?version=2\n`,
    ` ${base}?version=2`,
    `mll-workbench://policy/${'a'.repeat(5000)}/expense-policy?version=2`,
  ]) {
    const shown = typeof raw === 'string' && raw.length > 200 ? '一个五千多字的链接' : raw;
    compare(
      await outcome(() => parsePolicyLink(raw)),
      null,
      `打开 ${typeof shown === 'string' ? JSON.stringify(shown) : `不是字符串的值 ${typeof raw}`}`,
    );
  }
});

test('窗口没好或者没登录时先记住最新的链接，准备好之后只打开一次', async () => {
  const opened: string[] = [];
  const inbox = createLinkInbox((route: PolicyRoute) => {
    opened.push(`第 ${route.version} 版`);
  });
  const accept = (version: string) => outcome(() => inbox.accept(`${base}?version=${version}`));
  const setReady = (part: 'window' | 'account', value: boolean) =>
    outcome(() => inbox.setReady(part, value));

  compare(await accept('2'), true, '应用刚启动就收到第 2 版的链接');
  compare(await accept('3'), true, '又收到第 3 版的链接');
  compare(await accept('3&approve=1'), false, '又收到一条多带参数的链接');
  compare(opened, [], '窗口没好，也没登录，看有没有打开');
  await setReady('window', true);
  compare(opened, [], '窗口好了，还没登录');
  await setReady('account', true);
  compare(opened, ['第 3 版'], '登录之后，看打开了哪些');

  await setReady('window', false);
  await setReady('window', true);
  compare(opened, ['第 3 版'], '关掉窗口再打开，看刚才的链接有没有又打开一次');
  await accept('1');
  compare(opened, ['第 3 版', '第 1 版'], '窗口和登录都好着，收到第 1 版的链接');

  await setReady('account', false);
  await accept('2');
  compare(opened, ['第 3 版', '第 1 版'], '退出登录之后收到第 2 版的链接');
  await setReady('account', true);
  compare(opened, ['第 3 版', '第 1 版', '第 2 版'], '重新登录');
});
