// 运行 mvn test，把 Surefire 写的 XML 报告整理成好读的几行。
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const decode = (text) =>
  text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&#10;', '\n')
    .replaceAll('&amp;', '&');
const attribute = (tag, name) => decode(new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
/** 测试类打印的内容。XML 里没有 @AfterAll 打印的，所以让 Surefire 另写一个文件，从那里读。 */
const printed = (reports, suite) => {
  const file = join(reports, `${suite}-output.txt`);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};

/** 在 cwd 里运行测试。lines 是失败原因最多显示几行，返回 Maven 的退出码。 */
export function runTests({ cwd, args = [], env = process.env, lines = 1 }) {
  const reports = join(cwd, 'target/surefire-reports');
  rmSync(reports, { recursive: true, force: true });
  const windows = process.platform === 'win32';
  const result = spawnSync(
    windows ? 'mvn.cmd' : 'mvn',
    ['-B', '-q', '-ntp', '-Dstyle.color=never', '-Dsurefire.failIfNoSpecifiedTests=false']
      .concat('-Dmaven.test.redirectTestOutputToFile=true', args)
      .concat('test'),
    { cwd, env, encoding: 'utf8', shell: windows },
  );
  if (result.error) throw result.error;

  const files = existsSync(reports)
    ? readdirSync(reports).filter((file) => file.endsWith('.xml'))
    : [];
  if (files.length === 0) {
    console.log(result.stdout + result.stderr);
    console.log('一条测试也没有运行到');
    return 1;
  }

  const suites = files
    .map((file) => {
      const xml = readFileSync(join(reports, file), 'utf8');
      const head = /<testsuite [^>]*>/.exec(xml)[0];
      return {
        name: attribute(head, 'name').split('.').at(-1),
        time: Number(attribute(head, 'time')),
        cases: [...xml.matchAll(/<testcase([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)],
        output: printed(reports, attribute(head, 'name')),
      };
    })
    .filter((suite) => suite.cases.length > 0)
    .sort((a, b) => a.time - b.time);

  let total = 0;
  for (const { name, time, cases, output } of suites) {
    if (output.trim() !== '') console.log(output.trimEnd());
    console.log(`${name}（${time.toFixed(2)} 秒）`);
    const repeated = new Map();
    for (const [, tag, body = ''] of cases) {
      const failure = /<(?:failure|error)[^>]*>/.exec(body)?.[0];
      const skipped = /<skipped[^>]*>/.exec(body)?.[0];
      const test = attribute(tag, 'name') || name;
      total++;
      // 重复很多次的测试只写一行
      const once = /^(.*) repetition \d+ of \d+$/.exec(test)?.[1];
      if (once !== undefined) {
        const sum = repeated.get(once) ?? { count: 0, failed: 0, time: 0 };
        sum.count++;
        sum.time += Number(attribute(tag, 'time'));
        if (failure) sum.failed++;
        repeated.set(once, sum);
        continue;
      }
      console.log(`  ${failure ? '✗' : skipped ? '-' : '✓'} ${test}`);
      const message = attribute(failure ?? skipped ?? '', 'message').split('\n');
      const reason = message.map((line) => line.trim()).filter((line) => line !== '');
      for (const line of reason.slice(0, lines)) console.log(`      ${line}`);
    }
    for (const [test, { count, failed, time: spent }] of repeated) {
      console.log(
        `  ${failed > 0 ? '✗' : '✓'} ${test}：${count} 次里失败 ${failed} 次，共 ${spent.toFixed(1)} 秒`,
      );
    }
  }
  console.log(`共 ${total} 条`);
  return result.status ?? 1;
}
