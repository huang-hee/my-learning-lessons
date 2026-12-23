// 构建两个版本，让压缩后的代码真的抛一次错，再用留在服务端的源码映射找回源码位置。
//   node examples/source-map.ts
import { SourceMap, type SourceMapPayload } from 'node:module';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { build, type Rolldown } from 'vite';
import { describeError } from '../solution/src/diagnostics/describe-error.ts';
import { hash } from '../solution/src/diagnostics/hash.ts';

const site = 'http://workbench.test';
// describeError 靠 location 分辨哪些是自己的代码，在 Node 里要补一个
Object.assign(globalThis, { location: new URL(site) });

/** greeting 是和出错无关的另一个文件，两个版本只有它不同 */
async function buildRelease(greeting: string) {
  // region build
  const output = (await build({
    root: join(import.meta.dirname, 'crash'),
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'greeting',
        resolveId: (id) => (id === './greeting.js' ? '\0greeting' : undefined),
        load: (id) => (id === '\0greeting' ? greeting : undefined),
      },
    ],
    build: {
      write: false,
      // 照常生成 .map，但产物末尾不写它的地址，浏览器找不到
      sourcemap: 'hidden',
      rolldownOptions: {
        input: join(import.meta.dirname, 'crash/main.js'),
        // 压缩时留住函数名，组件线索里才看得出是谁；iife 是为了能直接执行
        output: { keepNames: true, format: 'iife' },
      },
    },
  })) as Rolldown.RolldownOutput;
  // endregion build
  const chunk = output.output[0];
  return { file: chunk.fileName, code: chunk.code, map: chunk.map!.toString() };
}

/** 相当于服务端的存储：按「版本 + 文件」找映射。这些文件不放到公开的目录 */
const maps = new Map<string, SourceMap>();

// region restore
function restore(release: string, frame: string): string {
  // 只有长度的 unlisted(24) 还原不了，原样返回
  const [, path, line, column] = /^(.+):(\d+):(\d+)$/.exec(frame) ?? [];
  const origin = maps.get(`${release} ${path}`)?.findOrigin(Number(line), Number(column));
  if (!origin || !('fileName' in origin)) return frame;
  // 映射里的路径相对产物目录，去掉开头的 ../
  const file = origin.fileName.replace(/^(\.\.\/)+/, '');
  return `${file}:${origin.lineNumber}:${origin.columnNumber}`;
}

/** 还原以后才分得清哪一层是第三方的，去掉它们再算指纹。一层都不剩，就用出错的组件算 */
function regroup(type: string, frames: string[], components: string[] = []) {
  const own = frames.filter((frame) => !/node_modules\/|^unlisted/.test(frame));
  const place = own.length > 0 ? own.slice(0, 3) : components.slice(0, 2);
  return { own, fingerprint: hash([type, ...place].join('|')).toString(16) };
}
// endregion restore

const releases = {
  '2.4.0': `export const greeting = '待确认';`,
  '2.4.1': `export const greeting = ['请', '确认'].join('');`,
};
const nameOf = (frame: string) =>
  frame.replace(/^.*node_modules\/([\w-]+)\/.*$/, 'node_modules/$1/…');
for (const [release, greeting] of Object.entries(releases)) {
  const { file, code, map } = await buildRelease(greeting);
  maps.set(`${release} /${file}`, new SourceMap(JSON.parse(map) as SourceMapPayload));
  runInThisContext(code, { filename: `${site}/${file}` });
  try {
    (globalThis as unknown as { renderPage: () => string }).renderPage();
  } catch (error) {
    const info = describeError(error);
    const frames = info.frames.map((frame) => restore(release, frame));
    const { own, fingerprint } = regroup(info.type, frames);
    console.log(`版本 ${release}：${info.type} ${info.message}`);
    console.log(`  客户端指纹 ${info.fingerprint}，报的位置和还原结果：`);
    info.frames.forEach((frame, index) => console.log(`    ${frame} → ${nameOf(frames[index]!)}`));
    console.log(`  去掉第三方剩 ${own.length} 层，重新算的指纹 ${fingerprint}`);
  }
}
