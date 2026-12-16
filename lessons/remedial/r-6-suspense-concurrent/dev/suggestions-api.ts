import type { Plugin } from 'vite';

const TOPICS = [
  'hooks',
  'suspense',
  'transition',
  'server components',
  'context',
  'reducer',
  'router',
  'forms',
  'testing',
  'performance',
  'memo',
  'effects',
  'refs',
  'portals',
  'error boundary',
  'streaming',
  'hydration',
  'compiler',
  'devtools',
  'profiler',
  'typescript',
  'vite',
  'css',
  'animation',
  'accessibility',
  'i18n',
  'state',
  'store',
  'cache',
  'fetch',
  'websocket',
  'sse',
  'markdown',
  'virtual list',
  'drag and drop',
  'charts',
  'auth',
  'upload',
  'pagination',
  'search',
];
const SUFFIXES = ['教程', '示例', '源码解读', '面试题', '最佳实践'];

/** 关键词的建议：40 个主题 × 5 种后缀，共 200 条，让列表足够长、渲染足够慢 */
export function suggestionsFor(query: string): string[] {
  const prefix = query.trim();
  return TOPICS.flatMap((topic) =>
    SUFFIXES.map((suffix) =>
      prefix === '' ? `${topic} ${suffix}` : `${prefix} ${topic} ${suffix}`,
    ),
  );
}

/** 每个关键词固定一个 250～650 毫秒的延迟：同样的输入每次表现一致，先发的请求也可能后到 */
export function delayFor(query: string): number {
  let hash = 0;
  for (const char of query) hash = (hash * 31 + char.charCodeAt(0)) % 401;
  return 250 + hash;
}

/**
 * 开发服务器上的 /api/suggestions?q=关键词，返回字符串数组。
 * 关键词里带「出错」时返回 500，用来看错误边界。
 */
export function suggestionsApi(): Plugin {
  return {
    name: 'r6-suggestions-api',
    configureServer(server) {
      server.middlewares.use('/api/suggestions', (req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const query = url.searchParams.get('q') ?? '';
        const timer = setTimeout(() => {
          if (query.includes('出错')) {
            res.statusCode = 500;
            res.end('模拟的服务端错误');
            return;
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify(suggestionsFor(query)));
        }, delayFor(query));
        // 浏览器放弃了这个请求就不再回复
        req.on('close', () => clearTimeout(timer));
      });
    },
  };
}
