// 拍本课的 DevTools 截图：起始代码的示例服务 + 本机 Chrome 的 DevTools（Chrome 远程调试端口自带的那一份前端）。
// 需要 Playwright（不在仓库的依赖里）：在装了 playwright 的目录里运行
//   node <本文件> <仓库根目录>
// 截图写到本文件所在的目录：heap-comparison.png、heap-retainers.png、heap-retainers-turn.png、cpu-bottom-up.png、cpu-flame.png。
// 只停止自己启动的进程；用到 5476（示例服务）、5477（Node 检查器）、5478（Chrome 远程调试）三个端口。
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = process.argv[2];
const lesson = join(repo, 'lessons/stage-2/2-16-memory-cpu-profiling');
const out = fileURLToPath(new URL('.', import.meta.url));
const run = (args, cwd) =>
  new Promise((resolve) =>
    spawn(process.execPath, args, { cwd, stdio: 'inherit' }).on('exit', resolve),
  );

const app = spawn(process.execPath, ['--inspect=127.0.0.1:5477', 'src/main.ts'], {
  cwd: join(lesson, 'starter'),
  env: { ...process.env, PORT: '5476' },
  stdio: 'ignore',
});
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--remote-debugging-port=5478'],
});
try {
  await sleep(1500);
  const [target] = await (await fetch('http://127.0.0.1:5477/json/list')).json();
  const ws = target.webSocketDebuggerUrl.replace('ws://', '');
  const page = await (
    await browser.newContext({ viewport: { width: 820, height: 640 }, deviceScaleFactor: 2 })
  ).newPage();
  await page.goto(`http://127.0.0.1:5478/devtools/js_app.html?ws=${ws}`);
  await sleep(2000);
  const dismiss = page.getByText('Don’t show again', { exact: true });
  if (await dismiss.count()) await dismiss.first().click();
  const text = (s) => page.getByText(s, { exact: true }).first();

  // 堆快照：热身 → 第一张 → 加压 1000 次 → 第二张 → 对比
  await run(['examples/load.ts', '200', '0'], lesson);
  await text('Memory').click();
  await text('Take snapshot').click();
  await page
    .getByText(/^Snapshot 1$|^Snapsh/)
    .first()
    .waitFor();
  await sleep(4000);
  await run(['examples/load.ts', '1000', '1000'], lesson);
  await text('Profiles').click();
  await text('Take snapshot').click();
  await sleep(12_000);
  await page.evaluate(() => {
    const selects = [];
    const walk = (root) => {
      for (const el of root.querySelectorAll('*')) {
        if (el.tagName === 'SELECT') selects.push(el);
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    walk(globalThis.document); // 在 DevTools 页面里执行
    const select = selects.find((s) =>
      [...s.options].some((o) => o.textContent.trim() === 'Comparison'),
    );
    select.value = [...select.options].find((o) => o.textContent.trim() === 'Comparison').value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(2000);
  await page.screenshot({
    path: join(out, 'heap-comparison.png'),
    clip: { x: 0, y: 0, width: 820, height: 330 },
  });

  for (const [name, file] of [
    ['RenderedMessage', 'heap-retainers.png'],
    ['TurnState', 'heap-retainers-turn.png'],
  ]) {
    await text('Filter by class')
      .click()
      .catch(() => page.mouse.click(365, 40));
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await page.keyboard.type(name);
    await sleep(1500);
    await page.mouse.click(212, 86); // 展开分组
    await sleep(1000);
    await page.mouse.click(300, 105); // 选中第一个实例，下方显示 Retainers
    await sleep(2000);
    await page.screenshot({ path: join(out, file), clip: { x: 0, y: 0, width: 820, height: 640 } });
  }

  // CPU：录制 → 调一次截断上下文的接口 → 停止 → Bottom-up 和火焰图
  await text('Performance').click();
  await sleep(1000);
  await text('Record').click();
  await sleep(1500);
  await fetch('http://127.0.0.1:5476/api/sessions/ses_1/context', { method: 'POST' });
  await sleep(500);
  await text('Stop').click();
  await sleep(6000);
  // 第一次录制后会弹出火焰图的快捷键说明，挡住下面的按钮；在它外面点一下关掉
  if (await page.getByText('Keyboard shortcuts for flame chart').first().isVisible()) {
    await page.mouse.click(400, 500);
    await sleep(500);
  }
  await text('Bottom-up').click();
  await sleep(1500);
  // 左边是注释栏，只截右边的时间线和下方的 Bottom-up 表
  await page.screenshot({
    path: join(out, 'cpu-bottom-up.png'),
    clip: { x: 240, y: 60, width: 580, height: 580 },
  });
  await page.mouse.click(400, 300);
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('w');
    await sleep(250);
  }
  await sleep(1000);
  await page.screenshot({
    path: join(out, 'cpu-flame.png'),
    clip: { x: 240, y: 60, width: 580, height: 200 },
  });
} finally {
  await browser.close();
  app.kill();
}
