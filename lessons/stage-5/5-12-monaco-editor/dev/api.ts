// 示例页和判题共用的模拟服务：接收 PUT /api/notice-files/<文件名>，按服务端自己的规则再查一遍
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

interface FieldError {
  pointer: string;
  message: string;
}

export function serverErrors(name: string, text: string): FieldError[] {
  if (name !== 'parameters.json') return [];
  const { nights, nightlyLimitYuan } = JSON.parse(text) as Record<string, number>;
  const errors: FieldError[] = [];
  if (nights! > 5) errors.push({ pointer: '/nights', message: '超过 5 晚要先提交行程审批' });
  if (nights! * nightlyLimitYuan! > 3000)
    errors.push({ pointer: '/nightlyLimitYuan', message: '合计超过 3000 元，要部门负责人确认' });
  return errors;
}

export async function handleApi(request: IncomingMessage, response: ServerResponse) {
  let text = '';
  for await (const chunk of request) text += String(chunk);
  const name = (request.url ?? '').split('/').at(-1)!;
  const errors = serverErrors(name, text);
  response
    .writeHead(errors.length ? 422 : 200, { 'content-type': 'application/json; charset=utf-8' })
    .end(JSON.stringify({ errors }));
}

export function apiPlugin(): Plugin {
  const install: Plugin['configureServer'] = (server) => {
    server.middlewares.use('/api/notice-files', (request, response) => {
      // 留一点延迟，看得见保存期间编辑器变成只读
      setTimeout(() => void handleApi(request, response), 400);
    });
  };
  return {
    name: 'notice-files-api',
    configureServer: install,
    configurePreviewServer: install as never,
  };
}
