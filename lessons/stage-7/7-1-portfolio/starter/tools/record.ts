// 把每条主张的验证命令跑一遍，输出写进 docs/offline.html。服务和网络都没有时，双击它也能打开。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface Claim {
  text: string;
  command: string;
  covers: string[];
}

interface Portfolio {
  title: string;
  claims: Claim[];
  offline: string;
}

const root = join(import.meta.dirname, '..');
const portfolio = JSON.parse(readFileSync(join(root, 'portfolio.json'), 'utf8')) as Portfolio;

/** 依据的代码和命令里提到的脚本，任何一个改了，指纹就变 */
function fingerprint({ command, covers }: Claim): string {
  const scripts = command.split(/\s+/).filter((word) => /\.\w+$/.test(word));
  const files = [...new Set([...covers, ...scripts])]
    .filter((file) => existsSync(join(root, file)))
    .sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\n${readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')}\n`);
  }
  return hash.digest('hex').slice(0, 12);
}

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const sections: string[] = [];
for (const claim of portfolio.claims) {
  const run = spawnSync(claim.command, { cwd: root, shell: true, encoding: 'utf8' });
  if (run.status !== 0) {
    console.error(`没有录制：「${claim.text}」的命令失败了\n${run.stdout}${run.stderr}`);
    process.exit(1);
  }
  sections.push(`    <h2>${escape(claim.text)}</h2>
    <pre>
$ ${escape(claim.command)}
${escape(run.stdout.trim())}</pre>
    <p>代码指纹 ${fingerprint(claim)}</p>`);
}

const page = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>${escape(portfolio.title)}</title>
  </head>
  <body>
    <h1>${escape(portfolio.title)}</h1>
${sections.join('\n')}
  </body>
</html>
`;
const file = join(root, portfolio.offline);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(file, page);
console.log(`已录制 ${sections.length} 条主张：${portfolio.offline}`);
