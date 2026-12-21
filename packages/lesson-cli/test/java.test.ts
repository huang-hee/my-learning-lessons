import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it.each([
  { label: '课程提供的同名测试', useProjectTests: false },
  { label: '项目自带的测试', useProjectTests: true },
])('使用$label判题时，保留学习者文件并只读取本次 Maven 报告', ({ useProjectTests }) => {
  const root = mkdtempSync(join(tmpdir(), 'Java 判题-'));
  try {
    const target = join(root, '练习副本');
    const tests = join(root, 'tests');
    const bin = join(root, 'bin');
    const gradePath = 'src/test/java/com/example/GradeTest.java';
    const reportPath = 'target/surefire-reports/TEST-com.example.GradeTest.xml';
    mkdirSync(join(target, 'src/test/java/com/example'), { recursive: true });
    mkdirSync(join(target, 'target/surefire-reports'), { recursive: true });
    mkdirSync(tests);
    mkdirSync(bin);
    writeFileSync(join(target, 'pom.xml'), '<project>课程项目依赖</project>');
    writeFileSync(join(target, gradePath), '// 学习者自己的测试');
    writeFileSync(join(target, reportPath), '<testsuite><testcase name="上次测试"/></testsuite>');
    writeFileSync(join(tests, 'GradeTest.java'), '// 课程判题测试');

    const fakeMaven = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
if (!process.argv.includes('test')) throw new Error('没有运行 test 生命周期');
if (readFileSync('pom.xml', 'utf8') !== '<project>课程项目依赖</project>') throw new Error('项目 POM 被替换了');
if (readFileSync('${gradePath}', 'utf8') !== process.env.JAVA_TEST_SOURCE) throw new Error('测试源码不正确');
if (process.env.JAVA_TEST_BROKEN === '1') {
  console.log('本次编译失败：' + process.cwd());
  process.exitCode = 1;
} else {
  mkdirSync('target/surefire-reports', { recursive: true });
  writeFileSync('${reportPath}', '<testsuite><testcase name="本次测试"/></testsuite>');
}
`;
    if (process.platform === 'win32') {
      writeFileSync(join(bin, 'fake-maven.mjs'), fakeMaven);
      writeFileSync(join(bin, 'mvn.cmd'), `@"${process.execPath}" "%~dp0fake-maven.mjs" %*\r\n`);
    } else {
      writeFileSync(join(bin, 'mvn'), `#!/usr/bin/env node\n${fakeMaven}`, { mode: 0o700 });
    }
    const runner = fileURLToPath(new URL('../src/java.ts', import.meta.url));
    const pathKey =
      Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';

    for (const broken of [false, true]) {
      const report = join(root, broken ? 'broken.xml' : 'passed.xml');
      const testSource = useProjectTests ? '--project-tests' : tests;
      const result = spawnSync(process.execPath, [runner, target, testSource, report], {
        env: {
          ...process.env,
          [pathKey]: `${bin}${delimiter}${process.env[pathKey] ?? ''}`,
          JAVA_TEST_BROKEN: broken ? '1' : '0',
          JAVA_TEST_SOURCE: useProjectTests ? '// 学习者自己的测试' : '// 课程判题测试',
        },
        encoding: 'utf8',
      });
      expect(result.status, result.stderr).toBe(broken ? 1 : 0);
      const xml = readFileSync(report, 'utf8');
      expect(xml).toContain(broken ? '本次编译失败' : '本次测试');
      if (broken) expect(xml).toContain(realpathSync(target));
      expect(xml).not.toContain('上次测试');
      expect(readFileSync(join(target, gradePath), 'utf8')).toBe('// 学习者自己的测试');
      expect(readFileSync(join(target, reportPath), 'utf8')).toContain('上次测试');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
