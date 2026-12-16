// 守的是：只给读屏看的文字（.mll-visually-hidden）不能把页面撑宽。
// 它绝对定位、1px 大小并被 clip 裁掉，但若不写 left，横向用的是静态位置：跟在没缩短的长文件路径等长文字后面时
// 会落到屏幕外，仍计入页面的滚动范围。脚本跑完后路径会缩短，所以只在脚本运行前或加载失败时出现，
// 手机上整页能横向滚动。仓库没有浏览器测试工具，这里断言样式本身：固定 left，且别处没有覆盖它。
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const themeDir = fileURLToPath(new URL('../theme', import.meta.url));

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(full);
    return entry.name.endsWith('.css') ? [full] : [];
  });
}

/** 取出选择器恰好是 selector 的规则里的声明 */
function declarations(css: string, selector: string): Map<string, string>[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Map<string, string>[] = [];
  for (const match of withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? '').split(',').map((item) => item.trim());
    if (!selectors.includes(selector)) continue;
    const map = new Map<string, string>();
    for (const part of (match[2] ?? '').split(';')) {
      const [name, ...value] = part.split(':');
      if (name?.trim() && value.length > 0) map.set(name.trim(), value.join(':').trim());
    }
    rules.push(map);
  }
  return rules;
}

describe('.mll-visually-hidden 不撑宽页面', () => {
  it('绝对定位，并固定 left，不用静态位置', () => {
    const css = readFileSync(path.join(themeDir, 'styles/global.css'), 'utf8');
    const [rule, ...rest] = declarations(css, '.mll-visually-hidden');
    expect(rest).toEqual([]);
    expect(rule?.get('position')).toMatch(/^absolute/);
    expect(rule?.get('left') ?? rule?.get('inset')).toBe('0');
    expect(rule?.get('width')).toBe('1px');
    expect(rule?.get('overflow')).toBe('hidden');
  });

  it('其他样式文件不另外定义或覆盖它', () => {
    const others = cssFiles(themeDir)
      .filter((file) => !file.endsWith(path.join('styles', 'global.css')))
      .filter((file) => /\.mll-visually-hidden\b/.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(themeDir, file));
    expect(others).toEqual([]);
  });
});
