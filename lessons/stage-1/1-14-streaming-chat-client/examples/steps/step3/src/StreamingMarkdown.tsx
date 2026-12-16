// 来自 1.8 的参考答案，原样带过来。
import { memo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { closeOpenSyntax } from './closeOpenSyntax.ts';
import { splitBlocks } from './splitBlocks.ts';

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

// region block
// 插件列表放在模块顶层：每次渲染都写 [remarkGfm] 会得到一个新数组，memo 就失效了
const remarkPlugins = [remarkGfm];

/** 一个块：只有文字或 components 变了才重新解析和渲染 */
const MarkdownBlock = memo(function MarkdownBlock({
  text,
  components,
}: {
  text: string;
  components: Components | undefined;
}) {
  return (
    <Markdown remarkPlugins={remarkPlugins} components={components}>
      {text}
    </Markdown>
  );
});
// endregion block

// region component
export function StreamingMarkdown({ text, streaming, components }: StreamingMarkdownProps) {
  const { blocks, tail } = splitBlocks(text);
  return (
    <>
      {/* 已完成的块只会在末尾追加，下标就是稳定的 key */}
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} text={block} components={components} />
      ))}
      <MarkdownBlock
        key="tail"
        text={streaming ? closeOpenSyntax(tail) : tail}
        components={components}
      />
    </>
  );
}
// endregion component
