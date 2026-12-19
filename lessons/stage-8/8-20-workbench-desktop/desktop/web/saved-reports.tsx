import { useEffect, useState } from 'react';

import { listReports, reportSaved } from './desktop-engine.ts';
import './saved-reports.css';

export function SavedReports() {
  const [reports, setReports] = useState<Awaited<ReturnType<typeof listReports>>>([]);
  const [issue, setIssue] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    let active = true;
    let revision = 0;
    async function refresh() {
      const request = ++revision;
      try {
        const reports = await listReports();
        if (active && request === revision) {
          setReports(reports);
          setIssue('');
        }
      } catch (error) {
        if (active && request === revision)
          setIssue(typeof error === 'string' ? error : '无法加载本地报告。');
      }
    }
    function onSaved(event: Event) {
      const notice = (event as CustomEvent<'submitted' | 'unavailable'>).detail;
      setStatus(
        notice === 'submitted' ? '报告已保存，已提交系统通知。' : '报告已保存，系统通知不可用。',
      );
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
    <section className="saved-reports" aria-labelledby="saved-reports-title">
      <h2 id="saved-reports-title">本地核对报告</h2>
      {status && <p role="status">{status}</p>}
      {issue && <p role="alert">{issue}</p>}
      {reports.length === 0 && !issue && <p>批准报告后，可以在这里重新打开。</p>}
      {[...reports].reverse().map((report) => (
        <details key={report.id}>
          <summary>{report.title}</summary>
          <p className="long-text">{report.body}</p>
        </details>
      ))}
    </section>
  );
}
