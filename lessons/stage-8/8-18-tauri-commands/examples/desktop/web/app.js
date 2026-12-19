const buttons = Array.from(document.querySelectorAll('.actions button'));
const status = document.querySelector('#status');
const policy = document.querySelector('#policy');

async function requestPolicy(library, version) {
  const request = { library, document: 'expense-policy', version };
  return window.__TAURI__.core.invoke('read_policy', request);
}

async function displayPolicy(button) {
  for (const action of buttons) action.disabled = true;
  policy.textContent = '';
  policy.hidden = true;
  status.textContent = '正在读取制度…';

  try {
    const result = await requestPolicy(button.dataset.library, Number(button.dataset.version));
    status.textContent = `${result.library} / ${result.document} · v${result.version}`;
    policy.textContent = result.text;
    policy.hidden = false;
  } catch (error) {
    const messages = new Map([
      ['DENIED', '拒绝读取：该文档不在允许范围内。'],
      ['READ_FAILED', '读取失败：样本缺失或内容不可读。'],
    ]);
    status.textContent = messages.get(error) ?? '桌面通信失败，请从课程启动器打开。';
  } finally {
    for (const action of buttons) action.disabled = false;
  }
}

for (const button of buttons) {
  button.addEventListener('click', () => void displayPolicy(button));
}
