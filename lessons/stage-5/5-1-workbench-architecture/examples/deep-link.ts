/** 工作台的地址表：生成链接、读链接，读不懂时说清缺什么 */

// region routes
const routes = {
  run: new URLPattern({ pathname: '/sessions/:sessionId/runs/:runId' }),
  approval: new URLPattern({ pathname: '/approvals/:runId/:callId' }),
  document: new URLPattern({ pathname: '/docs/:kbId/:docId/v:version(\\d+)' }),
};
type Page = keyof typeof routes;
// endregion routes

// region link
interface Citation {
  kbId: string;
  docId: string;
  version: number;
  start: number;
  end: number;
}

function documentLink({ kbId, docId, version, start, end }: Citation): string {
  const path = [kbId, docId, `v${version}`].map(encodeURIComponent).join('/');
  return `/docs/${path}?range=${start}-${end}`;
}
// endregion link

// region open
function open(link: string): string {
  const url = new URL(link, 'https://desk.example');
  for (const page of Object.keys(routes) as Page[]) {
    const groups = routes[page].exec(url)?.pathname.groups;
    if (groups)
      return `${page} ${JSON.stringify({ ...groups, ...Object.fromEntries(url.searchParams) })}`;
  }
  return '没有对应的页面，回到首页并提示「链接不完整」';
}
// endregion open

const link = documentLink({
  kbId: 'travel',
  docId: 'expense-policy',
  version: 2,
  start: 40,
  end: 58,
});
console.log('引用生成的链接：', link);
for (const address of [
  link,
  '/docs/travel/expense-policy',
  '/sessions/s_1/runs/run_a?step=call_1',
  '/approvals/run_a/call_1',
]) {
  console.log(`${address}\n  → ${open(address)}`);
}
