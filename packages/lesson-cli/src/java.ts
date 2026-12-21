import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { spawn } from 'cross-spawn';

const OMIT = new Set(['.git', 'target', 'node_modules']);
const OUTPUT_LIMIT = 8 * 1024 * 1024;
const FLAT_TEST_CLASS = 'com.example.GradeTest';

function copy(source: string, destination: string): void {
  cpSync(source, destination, {
    recursive: true,
    filter(path) {
      if (path !== source && OMIT.has(basename(path))) return false;
      const entry = lstatSync(path);
      if (!entry.isFile() && !entry.isDirectory()) {
        throw new Error(`无法隔离这个文件：${path}（请使用普通文件或目录）`);
      }
      return true;
    },
  });
}

async function runMaven(
  project: string,
  repo: string | undefined,
  phase: 'test' | 'package',
): Promise<{ code: number | null; output: string }> {
  const args = [
    '-B',
    '-q',
    '-f',
    join(project, 'pom.xml'),
    `-DtargetDir=${project}`,
    // 多模块课用 package 同时执行测试，并生成下游测试会检查的模块 JAR。
    phase,
  ];
  if (repo !== undefined) args.unshift(`-Dmaven.repo.local=${repo}`);
  if (phase === 'test') args.push('-DskipTests=false');
  const child = spawn('mvn', args, {
    cwd: project,
    env: { ...process.env, MAVEN_OPTS: `${process.env.MAVEN_OPTS ?? ''} -Dstyle.color=never` },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const chunks: Buffer[] = [];
  let size = 0;
  const collect = (chunk: Buffer) => {
    size += chunk.length;
    if (size <= OUTPUT_LIMIT) chunks.push(chunk);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  const code = await new Promise<number | null>((resolveCode, reject) => {
    child.once('error', reject);
    child.once('close', resolveCode);
  });
  if (size > OUTPUT_LIMIT) throw new Error('Maven 输出过长，没能确认判题结果');
  return { code, output: Buffer.concat(chunks).toString('utf8') };
}

function reportFiles(dir: string): string[] {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'target') {
        const reports = join(path, 'surefire-reports');
        return statSync(reports, { throwIfNoEntry: false })?.isDirectory()
          ? readdirSync(reports)
              .filter((name) => /^TEST-.*\.xml$/.test(name))
              .map((name) => join(reports, name))
          : [];
      }
      return reportFiles(path);
    }
    return [];
  });
}

function writeReport(files: string[], reportPath: string, output: string): void {
  if (files.length > 0) {
    const reports = files
      .map((path) => requireFile(path).replace(/^\s*<\?xml[^>]*\?>\s*/i, ''))
      .join('');
    writeFileSync(
      reportPath,
      `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>${reports}</testsuites>\n`,
    );
    return;
  }
  const escaped = output.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  writeFileSync(
    reportPath,
    `<?xml version="1.0" encoding="UTF-8"?><testsuites><testsuite name="Maven"><testcase classname="Maven" name="判题测试没能运行"><error message="Maven 没有生成 Surefire 报告">${escaped}</error></testcase></testsuite></testsuites>`,
  );
}

function copyTestsIntoProject(testProject: string, project: string): void {
  const rootPom = requireFile(join(project, 'pom.xml'));
  const modules = [...rootPom.matchAll(/<module>\s*([^<]+?)\s*<\/module>/g)].map((match) =>
    match[1]!.trim(),
  );
  if (modules.length === 0) {
    copy(testProject, project);
    return;
  }

  // 多模块项目的判题测试属于能运行 JUnit 的业务模块。保留被测根 POM，
  // 把测试源码放进声明了 JUnit/Surefire 的模块，Maven 才会按 reactor 生成各模块报告。
  const module = modules.find((name) => {
    const pom = join(project, name, 'pom.xml');
    if (!statSync(pom, { throwIfNoEntry: false })?.isFile()) return false;
    const text = requireFile(pom);
    return /junit-jupiter|maven-surefire-plugin/.test(text);
  });
  if (module === undefined) {
    throw new Error('多模块 Maven 项目没有找到可运行 JUnit 判题的模块');
  }
  const moduleSource = join(testProject, module, 'src', 'test');
  const source = statSync(moduleSource, { throwIfNoEntry: false })?.isDirectory()
    ? moduleSource
    : join(testProject, 'src', 'test');
  if (statSync(source, { throwIfNoEntry: false })?.isDirectory()) {
    cpSync(source, join(project, module, 'src', 'test'), { recursive: true });
  }
}

function requireFile(path: string): string {
  return readFileSync(path, 'utf8');
}

async function main(): Promise<number> {
  const [targetArg, testsArg, reportArg] = process.argv.slice(2);
  if (!targetArg || !testsArg || !reportArg) {
    throw new Error('Maven 判题需要 {target}、{tests}（或 --project-tests）和 {report}');
  }
  const target = realpathSync(targetArg);
  const tests = testsArg === '--project-tests' ? undefined : realpathSync(testsArg);
  const reportPath = resolve(reportArg);
  // 有独立判题 POM 的课程维持原来的组装方式。只有一份 GradeTest.java 时，沿用被测项目的 POM。
  const flatGrade =
    tests !== undefined && !statSync(join(tests, 'pom.xml'), { throwIfNoEntry: false })?.isFile()
      ? join(tests, 'GradeTest.java')
      : undefined;
  const phase = tests === undefined || flatGrade !== undefined ? 'test' : 'package';
  const required = [join(target, 'pom.xml')];
  if (flatGrade !== undefined) required.push(flatGrade);
  for (const file of required) {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`缺少文件：${file}`);
  }
  const runDir = realpathSync(mkdtempSync(join(dirname(reportPath), 'maven-')));
  const project = join(runDir, 'project');
  try {
    copy(target, project);
    const configuredRepo = process.env.MLL_MAVEN_REPO?.trim();
    if (flatGrade !== undefined) {
      const testFile =
        join(project, 'src', 'test', 'java', ...FLAT_TEST_CLASS.split('.')) + '.java';
      mkdirSync(dirname(testFile), { recursive: true });
      copy(flatGrade, testFile);
    } else if (tests !== undefined) {
      const testProject = join(runDir, 'tests');
      copy(tests, testProject);
      // 单模块测试 POM 可以直接作为项目 POM，多模块项目则把测试源码放入业务模块，保留 reactor。
      copyTestsIntoProject(testProject, project);
    }

    const repo =
      phase === 'package'
        ? configuredRepo || join(runDir, 'maven-repo')
        : configuredRepo && resolve(tests === undefined ? process.cwd() : target, configuredRepo);
    const result = await runMaven(project, repo || undefined, phase);
    const files = reportFiles(project);
    // Maven 的编译错误带绝对路径。练习课应提示原文件的位置，临时副本很快就会清理。
    const output =
      phase === 'test' ? result.output.replaceAll(project, () => target) : result.output;
    writeReport(
      flatGrade === undefined
        ? files
        : files.filter(
            (file) =>
              file === join(project, 'target', 'surefire-reports', `TEST-${FLAT_TEST_CLASS}.xml`),
          ),
      reportPath,
      output,
    );
    if (output !== '') process.stdout.write(output);
    return result.code === 0 ? 0 : 1;
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `Maven 判题未能启动或完成：${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
