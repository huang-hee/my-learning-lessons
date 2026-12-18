const { window, document } = globalThis;
const { travelDesk } = window;
const elem = (id) => document.getElementById(id);
const amounts = new Map([
  [2, 650],
  [3, 710],
]);

function showRoute(route) {
  if (!route) return;
  const amount = amounts.get(route.version);
  if (amount === undefined) return;
  elem('policy-result').textContent = `差旅制度 · 第 ${route.version} 版 · 每晚 ${amount} 元`;
}

const stop = travelDesk.onPolicy(showRoute);
window.addEventListener('pagehide', stop, { once: true });
travelDesk
  .installed()
  .then(({ version, arch, channel }) => {
    elem('installed').textContent = `本机版本 ${version} · ${arch} · ${channel}`;
  })
  .catch(() => {
    elem('installed').textContent = '读取应用版本失败';
  });

const decisions = {
  incompatible: '平台、架构或发布渠道不匹配',
  invalid: '版本记录格式无效',
  'up-to-date': '无需更新',
};

elem('check').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await travelDesk.check(elem('scenario').value);
    elem('update-result').textContent =
      result.status === 'available' ? `有可用版本 ${result.version}` : decisions[result.status];
  } catch {
    elem('update-result').textContent = '检查失败，可以重试';
  } finally {
    button.disabled = false;
  }
});

elem('open').addEventListener('click', async () => {
  try {
    const route = await travelDesk.preview(elem('link').value);
    elem('link-feedback').textContent = route ? '已定位条款。' : '链接格式有误。';
    if (route) showRoute(route);
  } catch {
    elem('link-feedback').textContent = '无法预览，可以重试。';
  }
});
