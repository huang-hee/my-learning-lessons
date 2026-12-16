import { useState, type ReactNode } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

// region question
// trace 记一笔：组件函数每被调用一次，记一次
function Sidebar() {
  trace('Sidebar');
  return <nav>会话列表</nav>;
}

function ChatList() {
  trace('ChatList');
  return <main>消息</main>;
}

function Layout({ children }: { children: ReactNode }) {
  const [wide, setWide] = useState(false);
  return (
    <div className={wide ? 'wide' : ''}>
      <button onClick={() => setWide(!wide)}>切换宽度</button>
      <Sidebar />
      {children}
    </div>
  );
}

export function Page() {
  return (
    <Layout>
      <ChatList />
    </Layout>
  );
}
// endregion question
