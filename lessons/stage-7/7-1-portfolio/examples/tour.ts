// 用法：node examples/tour.ts <作品目录>
// 照两分半演示的顺序走一遍：先看首页，再逐条跑主张，最后看没有服务器时拿什么
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readPortfolio } from '../dev/portfolio/manifest.ts';
import { runCommand } from '../dev/portfolio/run.ts';

const target = resolve(process.argv[2] ?? join(import.meta.dirname, '../solution'));
const { claims, offline } = readPortfolio(target);

console.log('一、别人先看到的\n');
const readme = join(target, 'README.md');
if (existsSync(readme)) {
  const lines = readFileSync(readme, 'utf8').split('\n').filter(Boolean);
  console.log(lines.slice(0, 2).join('\n'));
}

console.log('\n二、逐条跑主张');
for (const { text, kind, command } of claims) {
  console.log(`\n${kind === 'failure' ? '[出错时]' : '[正常时]'} ${text}\n$ ${command}`);
  const { code, output } = await runCommand(command, target);
  console.log(output.trimEnd());
  if (code !== 0) console.log(`（退出码 ${code}，这条现在演示不了）`);
}

console.log('\n三、没有服务器时');
const page = join(target, offline);
console.log(
  existsSync(page)
    ? `直接打开 ${offline}（${Math.ceil(statSync(page).size / 1024)} KB，不联网）`
    : `还没有 ${offline}，先运行 node tools/record.ts`,
);
