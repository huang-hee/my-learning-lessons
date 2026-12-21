import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const [target, report] = process.argv.slice(2);
const tests = fileURLToPath(new URL('.', import.meta.url));
const repo = process.env.MLL_MAVEN_REPO ?? path.join(tests, '.m2');
const buildDir = fs.mkdtempSync(path.join(tmpdir(), 'mll-java-grade-'));
try {
  const result = spawnSync(
    'mvn',
    [
      '-q',
      '-f',
      path.join(tests, 'pom.xml'),
      `-DtargetDir=${target}`,
      `-DgradeBuildDir=${buildDir}`,
      `-Dmaven.repo.local=${repo}`,
      'test',
    ],
    { encoding: 'utf8' },
  );
  const reports = path.join(buildDir, 'surefire-reports');
  const files = fs.existsSync(reports)
    ? fs.readdirSync(reports).filter((f) => f.startsWith('TEST-') && f.endsWith('.xml'))
    : [];
  const detail = (result.stderr || result.stdout || result.error?.message || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  let xml = files.length
    ? fs.readFileSync(path.join(reports, files[0]), 'utf8')
    : `<testsuite tests="1" failures="1"><testcase name="Maven 判题"><error message="Maven 测试未能运行">${detail}</error></testcase></testsuite>`;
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
  process.exitCode = result.status === 0 && files.length ? 0 : result.status || 1;
} finally {
  fs.rmSync(buildDir, { recursive: true, force: true });
}
