import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ask } from './ask.ts';
import { exportRows } from './export.ts';
import { search } from './search.ts';
import { createSnippets } from './snippets.ts';
import type { Deps } from './types.ts';

/** GET /health、/search?q=、/ask?q=、/snippet?doc=&start=&end=、/export */
export function createApp(deps: Deps): Server {
  const readSnippet = createSnippets(deps);

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', 'http://service');
    const param = (name: string) => url.searchParams.get(name) ?? '';
    const requestId = String(request.headers['x-request-id'] ?? '没有编号');
    switch (url.pathname) {
      case '/health':
        response.end('ok');
        return;
      case '/search':
        response.end(JSON.stringify(await search(deps.documents, param('q'))));
        return;
      case '/ask':
        await ask(deps, { requestId, question: param('q') }, response);
        return;
      case '/snippet':
        response.end(await readSnippet(param('doc'), Number(param('start')), Number(param('end'))));
        return;
      case '/export':
        await exportRows(deps, response);
        return;
      default:
        response.writeHead(404).end();
    }
  }

  return createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      deps.log({ requestId: '', event: '没处理的错误', error: String(error) });
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });
}
