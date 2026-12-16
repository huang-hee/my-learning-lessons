import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MessageBubble, TypingIndicator } from '../src/index.js';
import '../src/styles.css';

// 组件的演示页：开发时用 pnpm dev 打开，不属于要发布的包
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main style={{ maxWidth: 480, margin: '32px auto', display: 'grid', gap: 12 }}>
      <MessageBubble role="user" text="帮我总结一下这篇文章" />
      <MessageBubble role="assistant" text="好的，这篇文章主要讲了三件事……" />
      <TypingIndicator />
    </main>
  </StrictMode>,
);
