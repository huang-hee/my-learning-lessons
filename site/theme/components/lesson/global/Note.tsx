import type { ReactNode } from 'react';
import '../authoring.css';

/**
 * 正文里的补充说明：小一号、次要文字色，如自测题前的说明、练习命令后的提示。课文里直接写：
 * <Note>判题不通过时，输出会列出没满足的那一条要求。</Note>
 */
export default function Note({ children }: { children?: ReactNode }) {
  return <div className="mll-note">{children}</div>;
}
