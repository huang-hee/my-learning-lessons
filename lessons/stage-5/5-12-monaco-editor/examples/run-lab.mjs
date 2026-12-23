// 在本机的 Chrome 里跑一个实验，把结果打印出来：node examples/run-lab.mjs writes
import { fileURLToPath } from 'node:url';
import { openBrowser } from '../dev/browser.ts';
import { bundle, PageServer } from '../dev/serve.ts';

const lab = process.argv[2] ?? 'writes';
const root = fileURLToPath(new URL('labs', import.meta.url));
const server = new PageServer(await bundle(root, { minify: true }));
const url = await server.listen();
const browser = await openBrowser();
try {
  const page = await browser.newPage({ width: 1000, height: 600 });
  await page.goto(`${url}?lab=${lab}`);
  const result = await page.until(
    () => globalThis.document.title,
    [],
    (title) => title.startsWith('['),
    60_000,
  );
  if (result.startsWith('[')) console.log(JSON.parse(result).join('\n'));
  else console.error('实验没有跑完', page.problems);
} finally {
  await browser.close();
  await server.close();
}
