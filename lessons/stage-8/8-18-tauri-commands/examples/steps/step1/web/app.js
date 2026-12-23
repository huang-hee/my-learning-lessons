import { explainPolicy, readPolicy, stopExplaining } from './bridge.js';

const $ = (selector) => document.querySelector(selector);
const reading = [...document.querySelectorAll('[data-version]')];

/** 命令自己返回的错误是带 code 的对象，权限和参数错误是 Tauri 给的字符串。 */
function describe(error) {
  if (typeof error?.message === 'string') return error.message;
  console.error(error);
  return '桌面通信失败，详情见控制台。';
}

async function showPolicy({ dataset }) {
  $('#policy').hidden = true;
  $('#status').textContent = '正在读取…';
  for (const button of reading) button.disabled = true;
  try {
    const policy = await readPolicy(dataset.library, 'expense-policy', Number(dataset.version));
    $('#status').textContent = `${policy.library} / ${policy.document} · v${policy.version}`;
    $('#policy').textContent = policy.text;
    $('#policy').hidden = false;
  } catch (error) {
    $('#status').textContent = describe(error);
  } finally {
    for (const button of reading) button.disabled = false;
  }
}

for (const button of reading) button.addEventListener('click', () => void showPolicy(button));

let runId = '';

function show(event) {
  if (event.type === 'started') $('#explain-status').textContent = '正在生成…';
  if (event.type === 'delta') $('#answer').textContent += event.text;
  if (event.type === 'done') $('#explain-status').textContent = `依据：第 ${event.version} 版`;
  if (event.type === 'stopped') $('#explain-status').textContent = '已停止，上面是停止前的内容。';
}

$('#explain').addEventListener('click', async () => {
  runId = crypto.randomUUID();
  $('#answer').textContent = '';
  $('#explain').disabled = true;
  $('#stop').disabled = false;
  try {
    const target = { runId, library: 'travel', document: 'expense-policy', version: 2 };
    await explainPolicy(target, show);
  } catch (error) {
    $('#explain-status').textContent = describe(error);
  } finally {
    $('#explain').disabled = false;
    $('#stop').disabled = true;
  }
});

$('#stop').addEventListener('click', () => {
  stopExplaining(runId).catch((error) => ($('#explain-status').textContent = describe(error)));
});
