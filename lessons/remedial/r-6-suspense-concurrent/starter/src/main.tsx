import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

// 这个示例页要量渲染耗时，不包 StrictMode：开发模式下 StrictMode 会把每次渲染执行两遍，
// 慢列表的耗时也会跟着翻倍，和生产环境对不上
createRoot(document.getElementById('root')!).render(<App />);
