// 示例页和判题共用的模拟服务：核对引用、按城市查住宿上限。演练接口用来改动目录
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

type State = 'ok' | 'deleted' | 'forbidden';
export type Catalog = Record<string, { label: string; state: State }>;

export const createCatalog = (): Catalog => ({
  'expense-policy/2': { label: '差旅制度 v2', state: 'ok' },
  'expense-policy/1': { label: '差旅制度 v1', state: 'ok' },
  'welfare-policy/1': { label: '福利制度 v1', state: 'ok' },
});

const limits = [
  { city: '杭州', nightlyLimitYuan: 650 },
  { city: '广州', nightlyLimitYuan: 650 },
  { city: '贵阳', nightlyLimitYuan: 450 },
  { city: '桂林', nightlyLimitYuan: 480 },
];

export function handleApi(catalog: Catalog, request: IncomingMessage, response: ServerResponse) {
  const { pathname, searchParams } = new URL(request.url ?? '/', 'http://page');
  const send = (body: unknown) =>
    response
      .writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      .end(JSON.stringify(body));

  if (pathname === '/api/references') {
    // 查不到的和已删除的一样回答，不透露它是否存在过
    const answer = (id: string) => ({ id, ...(catalog[id] ?? { label: id, state: 'deleted' }) });
    send(searchParams.getAll('id').map(answer));
  } else if (pathname === '/api/city-limits') {
    const keyword = searchParams.get('q') ?? '';
    send(limits.filter(({ city }) => city.includes(keyword)));
  } else if (pathname.startsWith('/api/drill/')) {
    const action = pathname.split('/').at(-1);
    if (action === 'rename') catalog['expense-policy/2']!.label = '差旅与报销制度 v2';
    if (action === 'delete') catalog['expense-policy/1']!.state = 'deleted';
    if (action === 'forbid') catalog['welfare-policy/1']!.state = 'forbidden';
    if (action === 'reset') Object.assign(catalog, createCatalog());
    send({});
  } else response.writeHead(404).end();
}

export function apiPlugin(): Plugin {
  const catalog = createCatalog();
  const install: Plugin['configureServer'] = (server) => {
    server.middlewares.use((request, response, next) => {
      if (!request.url?.startsWith('/api/')) next();
      // 留一点延迟，看得见「正在查找」和「正在核对」
      else setTimeout(() => handleApi(catalog, request, response), 500);
    });
  };
  return {
    name: 'composer-api',
    configureServer: install,
    configurePreviewServer: install as never,
  };
}
