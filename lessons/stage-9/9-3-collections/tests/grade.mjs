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
    unique: '有序去重',
    count: '计数合并',
    order: '计数保持首次键顺序',
    ranking: '排行榜按数量降序',
    tie: '排行榜同分按名字稳定排序',
    snapshot: '快照不受源列表修改影响',
  };
  for (const [method, name] of Object.entries(names))
    xml = xml.replaceAll(`name="${method}"`, `name="${name}"`);
}
fs.writeFileSync(report, xml);
process.exit(result.status ?? 1);
