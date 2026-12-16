// 起始版本：一个聊天机器人，浏览器直接请求模型。
// 按课文「动手写」把它改成 Agent 产品的全链路，改完运行 pnpm lesson test 0.5 判题。
import type { Hop } from './vocabulary.ts';

// region pipeline
export const pipeline: Hop[] = [
  { from: 'user', to: 'web', carries: 'input', note: '把购物清单记成笔记' },
  { from: 'web', to: 'model', carries: 'model-request', note: '带着 API Key 直接请求' },
  { from: 'model', to: 'web', carries: 'model-reply', note: '逐字返回' },
  { from: 'web', to: 'user', carries: 'display', note: '逐字显示' },
];
// endregion pipeline
