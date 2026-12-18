import { $createTextNode, $getRoot } from 'lexical';
import type { Option, RequestPreview } from './options.ts';

export const referenceNodes = [];

export function $createReference(option: Extract<Option, { kind: '@' }>) {
  // 练习第二步将普通文字换成带身份的节点。
  return $createTextNode(`@${option.label}`);
}

export function $readRequest(): RequestPreview {
  return { text: $getRoot().getTextContent().trim(), documents: [] };
}
