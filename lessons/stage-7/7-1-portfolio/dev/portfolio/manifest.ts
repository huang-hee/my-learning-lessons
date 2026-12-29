import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fail } from './report.ts';

export interface Claim {
  text: string;
  kind: 'normal' | 'failure';
  command: string;
  /** 这条主张依据的代码：把其中任何一个清空，命令都应当失败 */
  covers: string[];
}

export interface Portfolio {
  title: string;
  start: { command: string; ready: string };
  claims: Claim[];
  mine: { file: string; what: string }[];
  sources: { lesson: string; what: string }[];
  limits: { text: string; next: string }[];
  decision: string;
  offline: string;
}

type Shape = 'string' | 'strings' | readonly [string, ...string[]];

const FIELDS: Record<keyof Portfolio, Shape | { object: readonly string[] }> = {
  title: 'string',
  start: { object: ['command', 'ready'] },
  claims: ['text', 'kind', 'command'],
  mine: ['file', 'what'],
  sources: ['lesson', 'what'],
  limits: ['text', 'next'],
  decision: 'string',
  offline: 'string',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function hasTexts(value: unknown, keys: readonly string[]): boolean {
  return isRecord(value) && keys.every((key) => typeof value[key] === 'string');
}

/** 读 portfolio.json，字段缺了或类型不对时说明是哪一个 */
export function readPortfolio(dir: string): Portfolio {
  const path = join(dir, 'portfolio.json');
  if (!existsSync(path)) {
    fail('没有找到 portfolio.json', '仓库根目录里有一份主张清单', '文件不存在');
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail('portfolio.json 读不出来', '合法的 JSON', (error as Error).message);
  }
  if (!isRecord(data)) fail('portfolio.json 的最外层不对', '一个对象', JSON.stringify(data));
  for (const [name, shape] of Object.entries(FIELDS)) {
    const value = data[name];
    const problem = (expected: string) =>
      fail(`portfolio.json 的 ${name} 不对`, expected, JSON.stringify(value) ?? '没有这个字段');
    if (shape === 'string') {
      if (typeof value !== 'string') problem('一段文字');
    } else if (typeof shape === 'object' && 'object' in shape) {
      if (!hasTexts(value, shape.object)) problem(`对象，里面有 ${shape.object.join('、')}`);
    } else if (typeof shape === 'object') {
      if (!Array.isArray(value) || !value.every((item) => hasTexts(item, shape))) {
        problem(`一个列表，每一项都有 ${shape.join('、')}`);
      }
    }
  }
  const portfolio = data as unknown as Portfolio;
  for (const { text, kind, covers } of portfolio.claims) {
    if (kind !== 'normal' && kind !== 'failure') {
      fail(`主张「${text}」的 kind 不对`, 'normal 或 failure', String(kind));
    }
    if (!Array.isArray(covers) || !covers.every((file) => typeof file === 'string')) {
      fail(`主张「${text}」的 covers 不对`, '一个文件路径的列表', JSON.stringify(covers) ?? '没有');
    }
  }
  return portfolio;
}
