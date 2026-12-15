import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../icons/Icon.tsx';

type CopyState = 'idle' | 'copied' | 'failed';

/** 「已复制」保持的时长，与设计稿说明一致 */
const FEEDBACK_MS = 2000;

/** 非安全上下文（如局域网 http 访问）没有 Clipboard API，退回到选中文本再复制 */
function copyWithSelection(text: string): boolean {
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
  }
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限被拒时同样退回
  }
  return copyWithSelection(text);
}

export interface CopyButtonProps {
  /** 点击时才取要复制的文字：代码块的内容在 DOM 里，渲染时拿不到 */
  getText: () => string;
  /** 读屏用的完整说明，如「复制代码」「复制命令」 */
  label: string;
}

/** 复制按钮：点击后 2 秒内显示「已复制」，结果同时通过读屏播报 */
export function CopyButton({ getText, label }: CopyButtonProps) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const onClick = async () => {
    const ok = await writeClipboard(getText());
    setState(ok ? 'copied' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), FEEDBACK_MS);
  };

  return (
    <>
      <button
        type="button"
        className={`mll-copy-button mll-copy-button--${state}`}
        aria-label={label}
        onClick={() => void onClick()}
      >
        <Icon name={state === 'copied' ? 'check' : state === 'failed' ? 'x' : 'copy'} />
        <span aria-hidden="true">
          {state === 'copied' ? '已复制' : state === 'failed' ? '复制失败' : '复制'}
        </span>
      </button>
      <span className="mll-visually-hidden" role="status">
        {state === 'copied'
          ? '已复制到剪贴板'
          : state === 'failed'
            ? '复制失败，请手动选择文字复制'
            : ''}
      </span>
    </>
  );
}
