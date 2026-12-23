// 打印浏览器交给读屏软件的信息：node examples/aria.mjs
import { fileURLToPath } from 'node:url';
import { openBrowser } from '../../5-12-monaco-editor/dev/browser.ts';
import { bundle, PageServer } from '../../5-12-monaco-editor/dev/serve.ts';

const root = fileURLToPath(new URL('../solution', import.meta.url));
const server = new PageServer(await bundle(root));
const url = await server.listen();
const browser = await openBrowser();
try {
  const page = await browser.newPage({ width: 1000, height: 800 });
  await page.goto(url);
  await page.until(
    () => globalThis.document.querySelector('.editor') !== null,
    [],
    (ready) => ready,
  );
  await page.run(() => globalThis.document.querySelector('.editor').focus());
  await page.type('请核对@差旅');
  await page.press('ArrowDown');
  await page.send('Accessibility.enable');

  for (const role of ['textbox', 'combobox']) {
    await page.run((value) => {
      const editor = globalThis.document.querySelector('.editor');
      editor.setAttribute('role', value);
      if (value === 'combobox') editor.setAttribute('aria-expanded', 'true');
    }, role);
    await page.settle();
    const { nodes } = await page.send('Accessibility.getFullAXTree');
    const editor = nodes.find(
      (node) => node.name?.value === '差旅问题' && node.role?.value === role,
    );
    console.log(`\nrole=${role}`);
    console.log(`名称 ${editor.name.value}，内容 ${editor.value?.value ?? '没有'}`);
    for (const { name, value } of editor.properties)
      console.log(
        `${name}: ${value.value ?? value.relatedNodes?.map(({ idref }) => idref).join()}`,
      );
    const active = nodes.find(
      (node) =>
        node.role?.value === 'option' &&
        node.properties?.some((p) => p.name === 'selected' && p.value.value),
    );
    console.log(`高亮的建议：${active?.name?.value}`);
  }
} finally {
  await browser.close();
  await server.close();
}
