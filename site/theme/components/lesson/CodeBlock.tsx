import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import type { ShikiPreProps as RspressShikiPreProps } from '@rspress/core/theme';
import { Icon } from '../../icons/Icon.tsx';
import { CopyButton } from './CopyButton.tsx';
import { codeBlockKind, codeLanguageLabel, isPathTitle, pathCandidates } from './lesson-utils.ts';
import './code.css';

/** 行内代码组件据此区分自己是不是在代码块里：MDX 对两者用的是同一个 code 映射 */
export const InsideCodeBlock = createContext(false);

export function useInsideCodeBlock(): boolean {
  return useContext(InsideCodeBlock);
}

/**
 * 在框架的 ShikiPreProps 上补本站转换器加的属性：
 * startLine 兼容旧写法；data-source-lines 表示每行带 data-line（源文件真实行号）。
 */
export interface ShikiPreProps extends RspressShikiPreProps {
  startLine?: number | string;
  'data-source-lines'?: string;
}

// SSR 时没有布局，useLayoutEffect 会告警；只在浏览器里用它
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? () => undefined : useLayoutEffect;

/**
 * 路径放不下时逐段省略开头，保留文件名。每次宽度变化都从完整路径重新试，
 * 直到放得下或只剩「…/文件名」；仍放不下就改为换行，保证文件名和扩展名完整可读。
 */
function useFittedPath(path: string) {
  const candidates = pathCandidates(path);
  const [level, setLevel] = useState(0);
  const [width, setWidth] = useState(0);
  const [wrapped, setWrapped] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  const lastWidth = useRef(0);

  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? 0);
      if (next === lastWidth.current) return;
      lastWidth.current = next;
      setLevel(0);
      setWrapped(false);
      setWidth(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (!element || width === 0 || wrapped) return;
    if (element.scrollWidth <= element.clientWidth) return;
    if (level < candidates.length - 1) setLevel(level + 1);
    else setWrapped(true);
  }, [level, width, wrapped, candidates.length]);

  return { ref, wrapped, text: candidates[Math.min(level, candidates.length - 1)] ?? path };
}

function CodePath({ path }: { path: string }) {
  const { ref, wrapped, text } = useFittedPath(path);
  return (
    <span
      className={`mll-code__path${wrapped ? ' mll-code__path--wrapped' : ''}`}
      ref={ref}
      title={path}
    >
      <span aria-hidden="true">{text}</span>
      <span className="mll-visually-hidden">文件 {path}</span>
    </span>
  );
}

/** 课文代码块：头部是文件路径、语言和复制按钮；长行在块内横向滚动 */
export function CodeBlock({
  title,
  filename,
  lang,
  lineNumbers,
  startLine,
  className,
  children,
  'data-source-lines': sourceLines,
}: ShikiPreProps) {
  const preRef = useRef<HTMLPreElement>(null);
  const kind = codeBlockKind(lang);
  // 输出块没有文件，标题栏默认写「输出」；命令和输出都不显示行号
  const path = filename ?? title ?? (kind === 'output' ? '输出' : undefined);
  const language = codeLanguageLabel(lang);
  const showLineNumbers = kind === 'source' ? lineNumbers !== false : lineNumbers === true;
  const firstLine = Number(startLine ?? 1);
  const lineStyle: CSSProperties | undefined =
    showLineNumbers && Number.isInteger(firstLine) && firstLine > 1
      ? { counterReset: `mll-line ${firstLine - 1}` }
      : undefined;

  // 复制内容取渲染后的文本：shiki 已把代码拆成高亮片段，行号是伪元素，不会被带上
  const getText = useCallback(() => {
    const code = preRef.current?.querySelector('code') ?? preRef.current;
    return (code?.textContent ?? '').replace(/\n$/, '');
  }, []);

  return (
    <div className={`mll-code${showLineNumbers ? ' mll-code--line-numbers' : ''}`}>
      <div className="mll-code__header">
        {kind === 'source' && <Icon name="file" className="mll-code__file-icon" />}
        {kind === 'shell' && <Icon name="terminal" className="mll-code__file-icon" />}
        {path && isPathTitle(path) ? (
          <CodePath path={path} />
        ) : path ? (
          // 说明性标题换行显示全文，不截断
          <span className="mll-code__label">{path}</span>
        ) : (
          <span className="mll-code__path" />
        )}
        {language && <span className="mll-code__lang">{language}</span>}
        <CopyButton getText={getText} label={path ? `复制代码：${path}` : '复制代码'} />
      </div>
      <InsideCodeBlock value={true}>
        {/* 只取需要的属性：框架转换器加的 wrapCode、fold 等不能透传到 DOM 上 */}
        <pre
          ref={preRef}
          className={['mll-code__body', className].filter(Boolean).join(' ')}
          // 可横向滚动的区域要能用键盘聚焦后左右滚动
          tabIndex={0}
          style={sourceLines ? undefined : lineStyle}
          data-lang={lang}
          data-source-lines={sourceLines}
        >
          {children}
        </pre>
      </InsideCodeBlock>
    </div>
  );
}
