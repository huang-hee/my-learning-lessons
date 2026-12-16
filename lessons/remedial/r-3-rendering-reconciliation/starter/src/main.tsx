import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

// 不在这里套 StrictMode：示例页用开关决定场景外面包不包 StrictMode，好对比两种情况下的次数
createRoot(document.getElementById('root')!).render(<App />);
