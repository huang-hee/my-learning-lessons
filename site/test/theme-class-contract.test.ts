import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DARK_CLASS } from '../theme/lib/theme-class.ts';

// 依赖框架内部的类名：框架升级后改名时，这组用例会先失败
const require = createRequire(import.meta.url);
const rspressDist = path.join(path.dirname(require.resolve('@rspress/core/package.json')), 'dist');
const read = (file: string) => readFileSync(file, 'utf8');

describe('深色类名契约', () => {
  it('框架运行时切换主题时给 html 加的是 DARK_CLASS', () => {
    const source = read(path.join(rspressDist, 'theme/logic/applyThemeToDOM.js'));
    expect(source).toContain(`classList.toggle('${DARK_CLASS}'`);
  });

  it('框架在首帧前注入的内联脚本用的也是 DARK_CLASS', () => {
    const source = read(path.join(rspressDist, 'node/constants.js'));
    expect(source).toContain(`classList.toggle('${DARK_CLASS}'`);
  });

  it('设计变量的深色取值挂在同一个类名上', () => {
    const tokens = read(new URL('../theme/styles/tokens.css', import.meta.url).pathname);
    expect(tokens).toContain(`html.${DARK_CLASS} {`);
  });
});
