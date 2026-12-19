const { invoke } = window.__TAURI__.core;
const policy = document.querySelector('#policy');
const result = document.querySelector('#result');

function run(buttonId, task) {
  const button = document.querySelector(buttonId);
  button.addEventListener('click', async () => {
    button.disabled = true;
    result.textContent = '处理中…';
    try {
      result.textContent = await task();
    } catch (error) {
      result.textContent = String(error);
    } finally {
      button.disabled = false;
    }
  });
}

run('#preview', async () => {
  await invoke('plugin:dialog|message', {
    title: '当前差旅制度',
    kind: 'info',
    message: policy.textContent,
  });
  return '系统提示已关闭';
});
run('#denied', () => invoke('plugin:dialog|open', { options: {} }));
run('#verify', () => invoke('verify_update'));

try {
  policy.textContent = await invoke('policy_summary');
} catch (error) {
  policy.textContent = String(error);
}
