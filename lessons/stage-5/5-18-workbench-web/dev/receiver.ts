// 本机的假收集端，开发和预览时都有，什么都不往外发。收到的上报打印在终端里。
import type { IncomingMessage } from 'node:http';
import type { Plugin, PreviewServer, ViteDevServer } from 'vite';
import { COLLECT, type Report } from '../solution/src/diagnostics/report.ts';

const MAX_BYTES = 64 * 1024;

export function localReceiver(): Plugin {
  const collect = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use(COLLECT, (request, response) => {
      readReports(request).then(
        (reports) => {
          for (const { release, kind, name, runId, data, error } of reports) {
            console.log(
              '收到上报',
              release,
              kind,
              name,
              runId ?? '',
              JSON.stringify(data ?? error),
            );
          }
          response.end(JSON.stringify({ accepted: reports.length, rejected: 0 }));
        },
        () => {
          response.writeHead(400).end();
        },
      );
    });
  };
  return { name: 'local-receiver', configureServer: collect, configurePreviewServer: collect };
}

async function readReports(request: IncomingMessage) {
  let body = '';
  for await (const chunk of request as AsyncIterable<Buffer>) {
    body += chunk.toString('utf8');
    if (body.length > MAX_BYTES) throw new RangeError('请求体太大');
  }
  return JSON.parse(body) as Report[];
}
