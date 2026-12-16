import { createContext, memo, use, useState } from 'react';
import { trace } from './trace.ts';

export { clearTrace, traced } from './trace.ts';

// region question
interface User {
  name: string;
  rename: (name: string) => void;
}
const UserContext = createContext<User | null>(null);

const Avatar = memo(function Avatar() {
  trace('Avatar'); // 记一笔：组件函数被调用了一次
  const user = use(UserContext);
  return <span>{user?.name}</span>;
});

export function App() {
  const [name, setName] = useState('小林');
  const [dark, setDark] = useState(false);
  return (
    <UserContext value={{ name, rename: setName }}>
      <button onClick={() => setDark(!dark)}>{dark ? '浅色' : '深色'}</button>
      <Avatar />
    </UserContext>
  );
}
// endregion question
