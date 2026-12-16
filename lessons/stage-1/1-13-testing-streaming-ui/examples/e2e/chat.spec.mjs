import { expect, test } from '@playwright/test';

/** 在页面上提问：在问题前加场景标记，让模拟模型按指定的方式回复 */
async function ask(page, scenario, question) {
  await page.goto('/');
  await page.getByLabel('输入问题').fill(`[[scenario:${scenario}]] ${question}`);
  await page.getByRole('button', { name: '发送' }).click();
}

const reply = (page) => page.locator('.message--assistant .message__content').last();

// region slow-stop
test('慢速回复：文字逐渐变长，点停止后不再变长，也不提示出错', async ({ page }) => {
  await ask(page, 'slow', '讲点什么');

  // 先等出现第一段文字，再等它变长：说明是一片一片到的
  await expect(reply(page)).not.toHaveText('…');
  const first = await reply(page).textContent();
  await expect
    .poll(async () => (await reply(page).textContent())?.length)
    .toBeGreaterThan(first.length);

  await page.getByRole('button', { name: /停止生成/ }).click();
  await expect(page.getByRole('button', { name: '发送' })).toBeVisible();
  const stopped = await reply(page).textContent();
  // 模拟模型每 300 毫秒发一片：等过两三片的时间，文字不该再变
  await page.waitForTimeout(1_000);
  await expect(reply(page)).toHaveText(stopped);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
// endregion slow-stop

// region stream-cut
test('中途断流：提示回复不完整，已经收到的文字留着', async ({ page }) => {
  await ask(page, 'stream-cut', '讲点什么');

  await expect(page.getByRole('alert')).toContainText('不完整');
  await expect(reply(page)).not.toHaveText('…');
  await expect(page.getByRole('alert').getByRole('button', { name: '重试' })).toBeVisible();
});
// endregion stream-cut

test('服务端 500：提示里带着状态码', async ({ page }) => {
  await ask(page, 'server-error', '你好');

  await expect(page.getByRole('alert')).toContainText('500');
});
