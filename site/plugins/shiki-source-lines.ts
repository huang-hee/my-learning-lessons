import type { UserConfig } from '@rspress/core';
import { decodeLineNumbers, getMetaValue } from './remark-lesson-code.ts';

type ShikiTransformer = NonNullable<
  NonNullable<NonNullable<UserConfig['markdown']>['shiki']>['transformers']
>[number];

/**
 * 把 remark 插件写进代码块 meta 的 sourceLines 展开，逐行挂到 data-line 上。
 * 代码块用它显示源文件的真实行号：截取时去掉的区域标记行不会让后面的行号错位。
 */
export function shikiSourceLines(): ShikiTransformer {
  return {
    name: 'mll-source-lines',
    pre(pre) {
      const raw = (this.options.meta as { __raw?: string } | undefined)?.__raw;
      const encoded = getMetaValue(raw, 'sourceLines');
      if (encoded) pre.properties = { ...pre.properties, 'data-source-lines': 'true' };
      return pre;
    },
    line(node, line) {
      const raw = (this.options.meta as { __raw?: string } | undefined)?.__raw;
      const encoded = getMetaValue(raw, 'sourceLines');
      if (!encoded) return node;
      const number = decodeLineNumbers(encoded)[line - 1];
      if (number !== undefined)
        node.properties = { ...node.properties, 'data-line': String(number) };
      return node;
    },
  };
}
