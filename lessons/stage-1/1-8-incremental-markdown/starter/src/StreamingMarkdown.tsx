import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

// region props
export interface StreamingMarkdownProps {
  /** 到目前为止收到的全部文字 */
  text: string;
  /** 是否还在生成。生成结束后尾部按原文渲染，不再补全 */
  streaming: boolean;
  /** 原样交给 react-markdown，用来替换某种元素的渲染方式。引用要保持不变，否则每个块都会重新渲染 */
  components?: Components;
}
// endregion props

// region starter
// 起始版本：每来一个字，整段文字重新解析、重新渲染一遍。
// 按课文「动手写」把它改成：已完成的块只渲染一次，正在生成的尾部补全后再渲染
export function StreamingMarkdown({ text, components }: StreamingMarkdownProps) {
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={components}>
      {text}
    </Markdown>
  );
}
// endregion starter
