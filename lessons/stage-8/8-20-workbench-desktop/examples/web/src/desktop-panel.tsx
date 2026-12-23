import { useEffect, useState } from 'react';

import {
  checkUpdate,
  confirmStarted,
  describe,
  installUpdate,
  listReports,
  type Report,
  reportSaved,
  restartApp,
} from './desktop.ts';
import './desktop-panel.css';

export function DesktopPanel() {
  // 组件挂上来，说明页面和命令都能用，这个版本不用再观察
  useEffect(() => {
    confirmStarted().catch((error: unknown) => console.error(error));
  }, []);

  return (
    <section className="desktop-panel" aria-label="本机功能">
      <SavedReports />
      <Updates />
    </section>
  );
}

function SavedReports() {
  const [reports, setReports] = useState<Report[]>([]);
  const [damaged, setDamaged] = useState(0);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const saved = await listReports();
        if (!active) return;
        setReports(saved.reports.toReversed());
        setDamaged(saved.damaged);
      } catch (error) {
        if (active) setStatus(describe(error));
      }
    }
    function onSaved(event: Event) {
      const notified = (event as CustomEvent<boolean>).detail;
      setStatus(notified ? '报告已保存。' : '报告已保存，系统通知没有发出去。');
      void refresh();
    }
    void refresh();
    window.addEventListener(reportSaved, onSaved);
    return () => {
      active = false;
      window.removeEventListener(reportSaved, onSaved);
    };
  }, []);

  return (
    <div>
      <h2>本地核对报告</h2>
      <p role="status">{status}</p>
      {damaged > 0 && <p>有 {damaged} 份文件读不出来，已经留在原来的目录里。</p>}
      {reports.length === 0 && <p>批准报告后，可以在这里重新打开。</p>}
      {reports.map((report) => (
        <details key={report.id}>
          <summary>{report.title}</summary>
          <p>{report.body}</p>
          <p>
            依据：{report.sources.join('、') || '早期的报告没有记录'}
            {report.savedAt > 0 && ` · ${new Date(report.savedAt).toLocaleString('zh-CN')}`}
          </p>
        </details>
      ))}
    </div>
  );
}

function Updates() {
  const [step, setStep] = useState<'idle' | 'found' | 'working' | 'installed'>('idle');
  const [status, setStatus] = useState('还没有检查。');

  async function check() {
    setStep('working');
    setStatus('正在检查…');
    try {
      const found = await checkUpdate();
      setStep(found ? 'found' : 'idle');
      setStatus(
        found ? `可以更新到 ${found.version}：${found.notes ?? '没有说明'}` : '已经是最新版本。',
      );
    } catch (error) {
      setStep('idle');
      setStatus(describe(error));
    }
  }

  async function install() {
    setStep('working');
    try {
      await installUpdate((event) => {
        if (event.type === 'downloading' && event.total) {
          setStatus(`正在下载 ${Math.round((event.received / event.total) * 100)}%`);
        }
        if (event.type === 'verified') setStatus('签名正确，正在安装…');
        if (event.type === 'installed') setStatus(`${event.version} 已装好，重启后生效。`);
      });
      setStep('installed');
    } catch (error) {
      setStep('found');
      setStatus(describe(error));
    }
  }

  async function restart() {
    try {
      await restartApp();
    } catch (error) {
      setStatus(describe(error));
    }
  }

  return (
    <div>
      <h2>更新</h2>
      <p role="status">{status}</p>
      {step === 'found' ? (
        <button type="button" onClick={() => void install()}>
          安装更新
        </button>
      ) : (
        <button type="button" disabled={step === 'working'} onClick={() => void check()}>
          检查更新
        </button>
      )}
      {step === 'installed' && (
        <button type="button" onClick={() => void restart()}>
          重启应用
        </button>
      )}
    </div>
  );
}
