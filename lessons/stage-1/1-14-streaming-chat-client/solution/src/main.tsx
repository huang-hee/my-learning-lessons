import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, type Suggestion } from './App.tsx';
import { DemoTools } from './DemoTools.tsx';
import './styles.css';

// 模拟模型按输入里的 [[scenario:名称]] 决定怎么回复，场景见 packages/mock-llm
const SUGGESTIONS: Suggestion[] = [
  { label: '普通回复', input: '[[scenario:text]] 介绍一下流式输出' },
  { label: '慢速回复', input: '[[scenario:slow]] 慢慢讲讲流式输出' },
  { label: '需要确认的工具', input: '[[scenario:tool-approval]] 帮我记一下购物清单' },
  { label: '工具出错', input: '[[scenario:tool-error]] 算一下 1/0' },
  { label: '模型出错', input: '[[scenario:server-error]] 随便聊聊' },
];

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App suggestions={SUGGESTIONS} toolbar={<DemoTools />} />
  </StrictMode>,
);
