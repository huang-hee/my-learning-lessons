import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRoot } from '../solution/src/catalog.ts';

const core = join(findRoot(import.meta.dirname), 'projects', 'agent-core');

/** 一个目录里全部源文件的行数 */
function countLines(dir: string, extension: string): number {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith(extension))
    .map((name) => readFileSync(join(dir, name), 'utf8').split('\n').length)
    .reduce((sum, lines) => sum + lines, 0);
}

// region count
const tests = join(core, 'contract-tests', 'tests');
const cases = readdirSync(tests)
  .map((name) => readFileSync(join(tests, name), 'utf8'))
  .reduce((sum, code) => sum + (code.match(/^\s*it\(/gm)?.length ?? 0), 0);
const spec = countLines(join(core, 'spec'), 'README.md');
const harness = countLines(join(core, 'contract-tests', 'src'), '.ts') + countLines(tests, '.ts');
console.log(`写一次：规格 ${spec} 行，契约测试 ${cases} 条，共 ${harness} 行`);

const sources = {
  Node: ['node/src', '.ts'],
  Python: ['python/agent_core', '.py'],
  Rust: ['rust/src', '.rs'],
  Java: ['java/src/main', '.java'],
} as const;
let total = 0;
for (const [name, [dir, extension]] of Object.entries(sources)) {
  const lines = countLines(join(core, dir), extension);
  total += lines;
  console.log(`写四次：${name} ${lines} 行`);
}
console.log(`规格改一条，要改 4 处，涉及的代码一共 ${total} 行`);
// endregion count
