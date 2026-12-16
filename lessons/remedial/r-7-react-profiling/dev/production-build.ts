// 用生产构建运行示例页：先 vite build，再用 vite preview 起一个静态服务器。
// 在仓库根目录运行：
//   node lessons/remedial/r-7-react-profiling/dev/production-build.ts [--profiling] [--mine] [--port 4173]
// --profiling 换成 react-dom 的 profiling 构建；--mine 运行 workspace/R.7 里自己的代码。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build, preview } from 'vite';

const { values } = parseArgs({
  options: {
    profiling: { type: 'boolean', default: false },
    mine: { type: 'boolean', default: false },
    port: { type: 'string', default: '4173' },
  },
});

const lessonDir = fileURLToPath(new URL('..', import.meta.url));
const configFile = join(lessonDir, 'dev', 'vite.config.ts');
if (values.mine) {
  const workspace = join(lessonDir, '..', '..', '..', 'workspace', 'R.7');
  if (!existsSync(workspace)) {
    console.error('还没有 workspace/R.7：先运行 pnpm lesson start R.7');
    process.exit(2);
  }
  process.env.LESSON_TARGET = workspace;
}
// vite.config.ts 读这两个环境变量；NODE_ENV 必须是 production，React 才会用生产版本
process.env.REACT_BUILD = values.profiling ? 'profiling' : 'production';
process.env.NODE_ENV = 'production';

await build({ configFile, logLevel: 'warn' });
const server = await preview({
  configFile,
  preview: { port: Number(values.port), strictPort: true },
});
console.log(
  `${values.profiling ? 'profiling' : '普通生产'}构建已启动：${server.resolvedUrls?.local[0] ?? ''}（Ctrl+C 结束）`,
);
