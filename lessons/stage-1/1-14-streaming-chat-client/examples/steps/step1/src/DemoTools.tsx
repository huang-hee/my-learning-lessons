// 示例页的演示工具：断开网络、刷新页面、换一个新会话。判题不用它。
// 这个文件是现成的，练习里不用改。
import { useEffect, useState } from 'react';

export function DemoTools() {
  const [offline, setOffline] = useState(false);

  // 刷新页面后，开关仍是刷新前的状态：读一次
  useEffect(() => {
    void fetch('/__network')
      .then((response) => response.json() as Promise<{ offline: boolean }>)
      .then((body) => setOffline(body.offline))
      .catch(() => {});
  }, []);

  // 开发服务器上的开关：断开时切断正在转发的事件流，之后发往 /v1/ 的请求都连不上
  async function toggleNetwork() {
    const response = await fetch('/__network', { method: 'POST' });
    setOffline(((await response.json()) as { offline: boolean }).offline);
  }

  // 本地只记了会话 id：清掉它再刷新，就从一个新会话开始
  function newSession() {
    sessionStorage.clear();
    window.location.reload();
  }

  return (
    <div className="demo-tools" aria-label="演示工具" role="group">
      <button
        type="button"
        className={offline ? 'chip chip--danger' : 'chip'}
        aria-pressed={offline}
        onClick={() => void toggleNetwork()}
      >
        {offline ? '恢复网络' : '断开网络'}
      </button>
      <button type="button" className="chip" onClick={() => window.location.reload()}>
        刷新页面
      </button>
      <button type="button" className="chip" onClick={newSession}>
        新会话
      </button>
    </div>
  );
}
