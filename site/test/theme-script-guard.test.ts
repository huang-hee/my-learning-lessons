import { runInNewContext } from 'node:vm';
import { getInlineThemeScript } from '@rspress/core/dist/node/constants.js';
import { describe, expect, it } from 'vitest';
import { guardThemeScript, rewriteThemeScript } from '../plugins/theme-script-guard.ts';

type Handler = ReturnType<typeof guardThemeScript>;
type Tags = Parameters<Handler>[0];
const context = {} as Parameters<Handler>[1];

/** 在隔离环境里执行主题脚本，返回 html 上的类名和 colorScheme */
function runScript(script: string, storage: unknown, systemDark: boolean) {
  const classes = new Set<string>();
  const root = {
    classList: {
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
    },
    style: { colorScheme: '' },
  };
  runInNewContext(script, {
    localStorage: storage,
    window: { matchMedia: () => ({ matches: systemDark }) },
    document: { documentElement: root },
  });
  return { dark: classes.has('rp-dark'), colorScheme: root.style.colorScheme };
}

const blockedStorage = {
  getItem(): never {
    throw new Error('SecurityError: access is denied');
  },
};

describe('主题初始化脚本改写', () => {
  it('只把读取本地存储包进 try/catch，其余原样保留', () => {
    const original = getInlineThemeScript(true);
    const rewritten = rewriteThemeScript(original);
    expect(rewritten).not.toBe(original);
    expect(rewritten).toContain('try{return localStorage.getItem');
    const unwrapped = rewritten.replace(
      /\(function\(\)\{try\{return (localStorage[^}]+)\}catch\(e\)\{return null\}\}\)\(\)/,
      '$1',
    );
    expect(unwrapped).toBe(original);
  });

  it('框架原脚本在禁用本地存储时抛错（缺陷前提）', () => {
    expect(() => runScript(getInlineThemeScript(true), blockedStorage, true)).toThrow();
  });

  it('改写后在禁用本地存储时不抛错，并跟随系统深色', () => {
    const script = rewriteThemeScript(getInlineThemeScript(true));
    expect(runScript(script, blockedStorage, true)).toEqual({ dark: true, colorScheme: 'dark' });
    expect(runScript(script, blockedStorage, false)).toEqual({
      dark: false,
      colorScheme: 'light',
    });
  });

  it('保存过的选择照常生效，与原脚本结果一致', () => {
    const original = getInlineThemeScript(true);
    const script = rewriteThemeScript(original);
    for (const saved of ['light', 'dark', 'auto', null]) {
      for (const systemDark of [true, false]) {
        const storage = { getItem: () => saved };
        expect(runScript(script, storage, systemDark)).toEqual(
          runScript(original, storage, systemDark),
        );
      }
    }
  });

  it('框架脚本变了或找不到时让构建失败', () => {
    const handler = guardThemeScript(true);
    expect(() => handler([], context)).toThrow(/没找到/);
    const changed = [{ tag: 'script', children: 'rspress-theme-appearance 新写法' }] as Tags;
    expect(() => handler(changed, context)).toThrow(/不一致/);
    expect(() => rewriteThemeScript('const saved = null')).toThrow(/写法变了/);
  });

  it('只替换主题脚本，其他标签不动', () => {
    const tags: Tags = [
      { tag: 'meta', attrs: { name: 'x' } },
      { tag: 'script', children: getInlineThemeScript(true) },
    ];
    const result = guardThemeScript(true)(tags, context);
    expect(result?.[0]).toBe(tags[0]);
    expect(String(result?.[1]?.children)).toContain('catch(e){return null}');
  });
});
