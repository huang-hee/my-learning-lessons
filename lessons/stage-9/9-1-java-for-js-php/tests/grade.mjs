import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const [target, report] = process.argv.slice(2);
const tests = path.dirname(new URL(import.meta.url).pathname);
const repo = process.env.MLL_MAVEN_REPO ?? path.join(tests, '.m2');
const result = spawnSync(
  'mvn',
  [
    '-q',
    '-f',
    path.join(tests, 'pom.xml'),
    `-DtargetDir=${target}`,
    `-Dmaven.repo.local=${repo}`,
    'test',
  ],
  { encoding: 'utf8' },
);
const reports = path.join(tests, 'target', 'surefire-reports');
const files = fs.existsSync(reports)
  ? fs.readdirSync(reports).filter((f) => f.startsWith('TEST-') && f.endsWith('.xml'))
  : [];
let xml = files.length
  ? fs.readFileSync(path.join(reports, files[0]), 'utf8')
  : `<testsuite tests="1" failures="1"><testcase name="Maven 判题"><error message="Maven 测试未能运行">${(result.stderr || '').replaceAll('&', '&amp;')}</error></testcase></testsuite>`;
if (files.length) {
  const names = {
    moneyCents: '金额保存分',
    moneyAdd: '金额相加返回新值',
    moneyRejectsNegative: '金额拒绝负数',
    capitalize: '文本首字母大写',
    capitalizeBoundaries: '首字母大写保留空边界',
    slug: 'slug 清理空白和符号',
    greetBlank: '问候处理空名字',
    greetTrim: '问候会去掉两端空白',
    greetNull: '问候处理 null 名字',
  };
  for (const [method, name] of Object.entries(names))
    xml = xml.replaceAll(`name="${method}"`, `name="${name}"`);
}
fs.writeFileSync(report, xml);
process.exit(result.status ?? 1);
