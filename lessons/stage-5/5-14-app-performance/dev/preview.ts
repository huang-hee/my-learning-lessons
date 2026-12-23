// 构建一份代码并在本机打开，供开发者工具录制。改了代码要重新运行。
//   node dev/preview.ts [代码目录]
import { resolve } from 'node:path';
import { serve } from './variants.ts';

const root = resolve(process.argv[2] ?? `${import.meta.dirname}/../starter`);
const { url } = await serve(root);
console.log(`生产构建已就绪：${url}\n按 Ctrl+C 结束`);
