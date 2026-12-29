import type { Catalog } from './types.ts';

export type Ref =
  { kind: 'lesson'; id: string } | { kind: 'file'; path: string } | { kind: 'link'; url: string };

const FORBIDDEN = new Set(['', '.', '..']);

export const parseRef = (text: string): Ref | null => {
  const [stage, order, ...rest] = text.split('.');
  if (stage !== undefined && order !== undefined && rest.length === 0) {
    const digits = (part: string) => part !== '' && [...part].every((c) => c >= '0' && c <= '9');
    if ((stage === 'R' || digits(stage)) && digits(order)) return { kind: 'lesson', id: text };
  }
  try {
    const url = new URL(text);
    return url.protocol === 'https:' ? { kind: 'link', url: text } : null;
  } catch {
    // 不是地址，接着当路径看
  }
  const parts = text.split('/');
  const looksLikePath = parts.length > 1 || /^[\w-]+\.[a-z]+$/i.test(text);
  if (!looksLikePath || parts.some((part) => FORBIDDEN.has(part))) return null;
  return { kind: 'file', path: text };
};

export const checkRef = (text: string, catalog: Catalog): string | null => {
  const ref = parseRef(text);
  switch (ref?.kind) {
    case 'lesson':
      return catalog.hasLesson(ref.id) ? null : `没有编号是 ${ref.id} 的课`;
    case 'file':
      return catalog.hasFile(ref.path) ? null : `找不到文件 ${ref.path}`;
    case 'link':
      return null;
    default:
      return `看不懂这条依据：${text}`;
  }
};
