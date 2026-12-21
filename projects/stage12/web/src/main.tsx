import { createRoot } from 'react-dom/client';
import { App } from './App';
import { readAdmissionToken } from './admission';

const token = readAdmissionToken(window.location, window.history);
const root = document.getElementById('root');

if (root === null) throw new Error('缺少工作台根节点。');

createRoot(root).render(<App initialToken={token} />);
