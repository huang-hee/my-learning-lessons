const { invoke, Channel } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { BaseDirectory, readDir, readTextFile } = window.__TAURI__.fs;

const $ = (selector) => document.querySelector(selector);
const inAppData = { baseDir: BaseDirectory.AppData };

/** 自己的命令返回带 code 的对象，权限、参数和插件的错误是字符串。 */
function describe(error) {
  if (typeof error?.message === 'string') return error.message;
  console.error(error);
  return '桌面通信失败，详情见控制台。';
}

async function open(name) {
  try {
    $('#text').value = await readTextFile(`notes/${name}.txt`, inAppData);
    $('#name').value = name;
    $('#status').textContent = `已打开 ${name}。`;
  } catch (error) {
    $('#status').textContent = describe(error);
  }
}

async function list() {
  // 第一次启动时 notes 目录还不存在
  const entries = await readDir('notes', inAppData).catch(() => []);
  const names = entries.map((entry) => entry.name).filter((name) => /^[a-z0-9-]+\.txt$/.test(name));
  $('#notes').replaceChildren(
    ...names.sort().map((file) => {
      const button = document.createElement('button');
      button.textContent = file.slice(0, -4);
      button.addEventListener('click', () => void open(button.textContent));
      return button;
    }),
  );
}

$('#save').addEventListener('click', async () => {
  $('#save').disabled = true;
  try {
    await invoke('save_note', { name: $('#name').value, text: $('#text').value });
    $('#status').textContent = '已保存。';
    await list();
  } catch (error) {
    $('#status').textContent = describe(error);
  }
  $('#save').disabled = false;
});

/** 链接要打开的笔记由 Rust 保管，页面准备好以后来取。 */
async function openRequested() {
  const name = await invoke('take_requested_note');
  if (name) await open(name);
}

$('#check').addEventListener('click', async () => {
  $('#update-status').textContent = '正在检查…';
  try {
    const found = await invoke('check_update');
    $('#install').disabled = !found;
    $('#update-status').textContent = found
      ? `可以更新到 ${found.version}：${found.notes ?? '没有说明'}`
      : '已经是最新版本。';
  } catch (error) {
    $('#update-status').textContent = describe(error);
  }
});

$('#install').addEventListener('click', async () => {
  const onEvent = new Channel();
  onEvent.onmessage = (event) => {
    if (event.type === 'downloading') {
      const percent = event.total ? `${Math.round((event.received / event.total) * 100)}%` : '';
      $('#update-status').textContent = `正在下载 ${percent}`;
    }
    if (event.type === 'verified') $('#update-status').textContent = '签名正确，正在安装…';
    if (event.type === 'installed') {
      $('#update-status').textContent = `${event.version} 已装好，重启后生效。`;
      $('#restart').disabled = false;
    }
  };
  $('#install').disabled = true;
  try {
    await invoke('install_update', { onEvent });
  } catch (error) {
    $('#update-status').textContent = describe(error);
    $('#install').disabled = false;
  }
});

$('#restart').addEventListener('click', () => void invoke('restart_app'));

await listen('note-requested', () => void openRequested());
await openRequested();
await list();
// 走到这里说明页面和命令都能用，不用再观察这个版本
await invoke('confirm_started');
document.documentElement.dataset.ready = 'true';
