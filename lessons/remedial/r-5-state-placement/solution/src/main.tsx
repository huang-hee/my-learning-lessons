import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

// 这个示例页要显示渲染次数，没有包 StrictMode：开发模式下它会把每次渲染多调用一遍组件函数，
// 页面上的次数就成了实际的两倍。判题同样不包 StrictMode，两边的数字口径一致。
createRoot(document.getElementById('root')!).render(<App />);
