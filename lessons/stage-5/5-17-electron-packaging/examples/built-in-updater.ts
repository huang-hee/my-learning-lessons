import type { AutoUpdater } from 'electron';

interface Options {
  autoUpdater: AutoUpdater;
  feed: string;
  report: (text: string) => void;
  /** 请用户保存手上的内容，同意重启时返回 true */
  confirmRestart: () => Promise<boolean>;
}

// #region built-in
/** 用 Electron 内置的更新器。macOS 上要求应用已经签名 */
export function connectBuiltInUpdater({ autoUpdater, feed, report, confirmRestart }: Options) {
  let busy = false;
  // 没有人监听 error 时，出错会让主进程抛出未处理的异常
  autoUpdater.on('error', (error) => {
    busy = false;
    report(`更新失败：${error.message}`);
  });
  autoUpdater.on('update-not-available', () => {
    busy = false;
    report('已经是最新版本');
  });
  // 走到这里时，系统已经开始下载了
  autoUpdater.on('update-available', () => report('正在下载更新'));
  autoUpdater.on('update-downloaded', () => {
    void confirmRestart().then((agreed) => {
      // 不同意也没关系，下次启动时会装上
      if (agreed) autoUpdater.quitAndInstall();
    });
  });
  autoUpdater.setFeedURL({ url: feed });

  /** 查两次会下载两次，所以自己记着有没有在查 */
  return function check() {
    if (busy) return;
    busy = true;
    autoUpdater.checkForUpdates();
  };
}
// #endregion built-in
