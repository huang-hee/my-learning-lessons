/* global window, document */
const { platform } = window;
const element = (id) => document.getElementById(id);

/** 页面自带的制度样本。链接里的编号要在这里查得到才显示 */
const policies = {
  'travel/expense-policy': {
    1: '住宿每晚最高报销 500 元。',
    2: '住宿每晚最高报销 650 元。',
    3: '住宿每晚最高报销 710 元。',
  },
};

platform.onOpenPolicy(({ kbId, docId, version }) => {
  const versions = policies[`${kbId}/${docId}`] ?? {};
  const text = Object.hasOwn(versions, version) ? versions[version] : undefined;
  element('policy').textContent = text
    ? `差旅与报销制度，第 ${version} 版：${text}`
    : `没有找到 ${kbId} 里的 ${docId} 第 ${version} 版。`;
});

const reasons = {
  'up-to-date': '已经是最新版本。',
  'not-in-rollout': '已经是最新版本。',
  incompatible: '这台电脑没有可用的更新。',
};
const problems = {
  network: '连不上更新服务器，或者下载中断了。',
  stalled: '服务器太久没有响应。',
  untrusted: '更新清单的签名不对，已经丢弃。',
  bad_manifest: '更新清单的格式不对，已经丢弃。',
  too_large: '下载的内容和清单对不上，已经丢弃。',
  corrupt: '下载的内容和清单对不上，已经丢弃。',
  install_failed: '没有装上，现在的版本可以继续用。',
};
const actions = {
  check: ['检查更新', platform.checkUpdate],
  download: ['下载更新', platform.downloadUpdate],
  install: ['重启并安装', platform.installUpdate],
};
let current = actions.check[1];

function offer(name, disabled = false) {
  const [label, run] = actions[name];
  current = run;
  element('update-action').textContent = label;
  element('update-action').disabled = disabled;
}

function render(state) {
  const status = element('update');
  const release = state.release;
  element('progress').hidden = state.step !== 'downloading';
  if (state.step === 'idle') offer('check');
  if (state.step === 'checking') {
    status.textContent = '正在检查…';
    offer('check', true);
  }
  if (state.step === 'none') {
    status.textContent = reasons[state.reason];
    offer('check');
  }
  if (state.step === 'available') {
    const required = release.required ? '现在的版本已经停止支持，请尽快更新。' : '';
    status.textContent = `可以更新到 ${release.version}。${release.notes}${required}`;
    offer('download');
  }
  if (state.step === 'downloading') {
    const percent = Math.floor((state.received / release.file.size) * 100);
    status.textContent = `正在下载 ${release.version}，${percent}%`;
    element('progress').value = percent;
    offer('download', true);
  }
  if (state.step === 'ready') {
    status.textContent = `${release.version} 已经下载好。安装会重启工作台，请先保存手上的内容。`;
    offer('install');
  }
  if (state.step === 'installing') {
    status.textContent = `正在安装 ${release.version}…`;
    offer('install', true);
  }
  if (state.step === 'failed') {
    status.textContent = `${problems[state.code] ?? '出了意外的错误。'}可以重试。`;
    offer(state.retry);
  }
}

platform.onUpdateState(render);
element('update-action').addEventListener('click', () => void current());

let signedIn = false;
element('account').addEventListener('click', async () => {
  signedIn = !signedIn;
  element('account').textContent = signedIn ? '退出登录' : '登录';
  await platform.setSignedIn(signedIn);
});

// 监听都装好了才告诉主进程，之前收到的链接这时才会送过来
const { version, update } = await platform.pageReady();
element('version').textContent = `版本 ${version}`;
render(update);
