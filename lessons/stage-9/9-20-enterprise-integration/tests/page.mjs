// 在一个假的页面里运行首页的脚本，隔 60 毫秒点两下「提交申请」，再改了内容点一下，
// 打印每次请求带的 Idempotency-Key。页面的 HTML 从标准输入读。
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const html = readFileSync(0, 'utf8');
const script = /<script type="module">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';

/** 什么属性都有、什么方法都能调用的元素。 */
const element = () =>
  new Proxy(() => {}, {
    get: (own, name) => {
      if (name === Symbol.toPrimitive || name === 'then') return undefined;
      return name in own ? own[name] : name === 'disabled' ? false : element();
    },
    apply: () => element(),
  });
const elements = new Map();
const document = {
  getElementById: (id) => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  },
  createElement: element,
};

const keys = [];
async function fetch(url, options = {}) {
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  if (url === '/api/me') {
    return reply(200, { name: 'ada', approver: false, csrf: { headerName: 'X-CSRF', token: 't' } });
  }
  if (url !== '/api/approvals') return reply(200, {});
  if (options.method !== 'POST') return reply(200, []);
  const key = new Headers(options.headers).get('Idempotency-Key');
  const known = keys.includes(key);
  keys.push(key);
  await sleep(10);
  return reply(known ? 200 : 201, { id: 'apr_1' });
}
class FormData {
  *[Symbol.iterator]() {
    yield* [
      ['ticketId', 'WO-1001'],
      ['title', '事由'],
    ];
  }
}

const AsyncFunction = (async () => {}).constructor;
const inject = { document, fetch, FormData, setInterval: () => 0, location: { reload() {} } };
await new AsyncFunction(...Object.keys(inject), script)(...Object.values(inject));

const form = document.getElementById('create');
/** 按钮禁用时，浏览器不会触发提交。 */
const click = () => {
  if (document.getElementById('submit').disabled) return;
  void form.onsubmit({ preventDefault() {}, target: form });
};
click();
await sleep(60);
click();
await sleep(60);
const clicks = keys.splice(0);
form.oninput({ target: form });
click();
await sleep(60);
console.log(JSON.stringify({ clicks, changed: keys[0] }));
