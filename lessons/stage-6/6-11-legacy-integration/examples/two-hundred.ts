/** 出了什么事都回 200：四种响应放在一起看。node examples/two-hundred.ts */
import { LEGACY_ACCOUNT, startLegacy } from '../legacy/server.ts';

let now = 0;
const legacy = await startLegacy({ now: () => now });
const decoder = new TextDecoder('gb18030');

async function show(what: string, path: string, body?: URLSearchParams): Promise<string> {
  const response = await fetch(legacy.origin + path, body ? { method: 'POST', body } : {});
  const text = decoder.decode(await response.arrayBuffer());
  const [first = ''] = text.split(/\r?\n/);
  // 会话号等于临时的密码，不打印
  const shown = first.replace(/^0000\|[0-9a-f]{16}$/, '0000|（会话号）');
  console.log(`${what}  ${response.status}  ${shown.slice(0, 44)}`);
  return text;
}

try {
  // #region responses
  const { user, password } = LEGACY_ACCOUNT;
  await show('密码不对', '/zsbz/login.do', new URLSearchParams({ yh: user, mm: 'x' }));
  const ok = await show(
    '登录成功',
    '/zsbz/login.do',
    new URLSearchParams({ yh: user, mm: password }),
  );
  const sid = ok.split('|')[1];
  await show('一秒内第 3 次', `/zsbz/export.do?sid=${sid}&p=1`);
  now += 1000;
  await show('取到数据', `/zsbz/export.do?sid=${sid}&p=1`);
  now += 11 * 60_000;
  await show('放了 11 分钟', `/zsbz/export.do?sid=${sid}&p=2`);
  // #endregion responses
} finally {
  await legacy.stop();
}
