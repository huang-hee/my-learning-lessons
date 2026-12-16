// 包的入口：使用方能导入的东西都从这里导出。
// 相对路径写 .js：TypeScript 会对应到 .tsx 源文件，生成的类型声明里也保持 .js，使用方才能找到
export { MessageBubble, type MessageBubbleProps } from './MessageBubble.js';
export { TypingIndicator, type TypingIndicatorProps } from './TypingIndicator.js';
