import { useEffect, useState } from 'react';
import { AuditSnapshot, subscribeAudit } from './auditFeed.ts';
import { loadAudit } from './loadAudit.ts';

export function AuditPanel({ close }: { close: () => void }) {
  const [snapshot, setSnapshot] = useState<AuditSnapshot>();
  const [failed, setFailed] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<number>();

  useEffect(() => {
    let active = true;
    void loadAudit().then(
      (raw) => {
        if (active) setSnapshot(new AuditSnapshot(raw));
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!snapshot) return;
    return subscribeAudit(snapshot, setLastUpdate);
  }, [snapshot]);

  const [id, , , area, rule, value, source] = snapshot?.rows[0]?.split('\t') ?? [];

  return (
    <section className="card audit" aria-labelledby="audit-title" data-audit>
      <div className="card-heading">
        <h2 id="audit-title">核对记录</h2>
        <button type="button" className="secondary" onClick={close} data-close>
          关闭记录
        </button>
      </div>
      {failed && <p role="alert">载入失败。请刷新页面后再试。</p>}
      {!snapshot && !failed && <p role="status">正在读取核对记录…</p>}
      {snapshot && (
        <>
          <p data-audit-ready={snapshot.rows.length}>
            {snapshot.rows.length.toLocaleString('zh-CN')} 条本地核对记录
          </p>
          <p>
            {id} · {area} · {rule} {value} · {source}
          </p>
          <p role="status">
            {lastUpdate === undefined
              ? '待接收模拟更新'
              : `已收到更新，当前快照含 ${lastUpdate} 条记录`}
          </p>
        </>
      )}
    </section>
  );
}
