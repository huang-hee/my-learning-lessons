/** 没有写进 package.json 的包，能不能找到 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

// region ghost
for (const [name, dir, why] of [
  ['eslint', 'packages/ui', '写在工作区根目录'],
  ['scheduler', 'apps/workbench', 'react-dom 依赖它'],
  ['react', 'packages/projection', '只有别的包声明了它'],
]) {
  const require = createRequire(join(import.meta.dirname, dir, 'package.json'));
  let result = '找得到';
  try {
    require.resolve(name);
  } catch (error) {
    result = error.code;
  }
  console.log(`${dir} 导入 ${name}（${why}）：${result}`);
}
// endregion ghost
