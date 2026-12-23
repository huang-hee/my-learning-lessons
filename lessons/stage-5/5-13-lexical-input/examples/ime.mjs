// 用调试协议模拟一次拼音输入，打印页面收到的事件：node examples/ime.mjs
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
  await page.run(() => {
    globalThis.log = [];
    const names = ['keydown', 'compositionstart', 'beforeinput', 'input', 'compositionend'];
    for (const name of names)
      globalThis.addEventListener(
        name,
        (event) => {
          const { key, keyCode, inputType, data, isComposing } = event;
          const detail = key ? `${key} keyCode=${keyCode}` : `${inputType ?? ''} ${data ?? ''}`;
          globalThis.log.push(`${name}\t${detail.trim()}\tisComposing=${isComposing ?? '-'}`);
        },
        true,
      );
    globalThis.document.querySelector('.editor').focus();
  });

  // #region ime
  /** 输入法用掉的按键：键名还在，keyCode 是 229 */
  const imeKey = (key) =>
    page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: 229 });

  await imeKey('c');
  await page.send('Input.imeSetComposition', { text: 'chai', selectionStart: 4, selectionEnd: 4 });
  await imeKey('Enter');
  await page.send('Input.insertText', { text: '差' }); // 上屏
  // #endregion ime
  await page.settle();
  console.log((await page.run(() => globalThis.log)).join('\n'));
} finally {
  await browser.close();
  await server.close();
}
