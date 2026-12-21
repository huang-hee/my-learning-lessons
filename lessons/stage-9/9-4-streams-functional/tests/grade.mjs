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
    count: '按级别计数',
    slow: '筛出慢路径并去重',
    firstError: '首条错误是 Optional',
    noError: '没有错误时返回空 Optional',
    average: '按路径平均延迟',
    inputUnchanged: '统计不改动输入顺序',
    threshold: '阈值使用严格大于',
  };
  for (const [method, name] of Object.entries(names))
    xml = xml.replaceAll(`name="${method}"`, `name="${name}"`);
}
fs.writeFileSync(report, xml);
process.exit(result.status ?? 1);
