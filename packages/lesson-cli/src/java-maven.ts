import { describeCompileFailure, type JavaSource } from './java-compile.ts';
import type { CaseResult } from './reporters/types.ts';

/** 读懂 Maven 自己的错误（pom.xml、插件、依赖），写成给学习者看的说明。编译错误在 java-compile.ts。 */

type Failure = Pick<CaseResult, 'message' | 'expected' | 'actual' | 'stack'>;

/** 用例自己启动 Maven 构建一个工程没有成功：Grade.buildFailed 交过来的 */
export interface MavenRun {
  /** 构建的目录，已经解析过符号链接 */
  dir: string;
  /** 这个目录在练习里的位置，如 notes；空的是练习目录本身，编译的是学习者自己写的测试 */
  shown: string;
  output: string;
}

const NOISE =
  /^(?:Some problems were encountered|The build could not read|The project .* has \d+ errors?|To see the full stack trace|Re-run Maven|For more information|\[Help|-> \[Help|After correcting|mvn <args>|BUILD FAILURE|COMPILATION ERROR|.* \.{3,} FAILURE \[)/;

const withoutHelp = (line: string) => line.replace(/ -> \[Help \d+\]\s*$/, '').trim();

/** [ERROR] 开头的行，去掉重复的、模块进度和 Maven 固定的帮助提示 */
/**
 * Maven 说本地仓库里缺构件。最后一种是上次没找到时留下的 .lastUpdated，不带 -U 就不会再去下载。
 */
export const MISSING_ARTIFACT =
  /in offline mode|has not been downloaded from it before|artifacts could not be resolved|one of its dependencies could not be resolved|Could not (?:resolve|collect) dependencies|Failed to read artifact descriptor|Could not (?:find|transfer) artifact|during a previous attempt/;

export function mavenErrors(output: string, count = 6): string {
  const lines = output
    .split(/\r?\n/)
    .filter((line) => /^\[(?:ERROR|FATAL)\]\s*\S/.test(line))
    .map((line) => line.replace(/^(?:\[\w+\]\s*)+/, ''))
    .filter((line) => !NOISE.test(line))
    .map(withoutHelp);
  return [...new Set(lines)].slice(0, count).join('\n');
}

/** 临时副本里的绝对路径写成练习目录里的路径，Windows 的反斜杠也换掉 */
function localize(text: string, stage: string, display: string): string {
  return text
    .split(stage)
    .map((part, index) =>
      index > 0 && /^[/\\]/.test(part)
        ? display + part.slice(1).replace(/^[^\s:]*/, (path) => path.replaceAll('\\', '/'))
        : part,
    )
    .join('');
}

type Rule = readonly [pattern: RegExp, describe: (match: RegExpExecArray) => string];

/** org.slf4j:slf4j-nop:jar 里学习者写过的只有前两段 */
const coordinate = (text: string) => text.split(':').slice(0, 2).join(':');
const artifactId = (plugin: string) => plugin.split(':')[1] ?? plugin;

const XML: readonly Rule[] = [
  [
    /^Unrecognised tag: '(.+?)'/,
    (m) => `<${m[1]}> 不该出现在这里：前面多半少了一个结束标签，或者标签名拼错了`,
  ],
  [
    /^end tag name <\/(.+?)> must match start tag name <(.+?)> from line (\d+)/,
    (m) => `第 ${m[3]} 行的 <${m[2]}> 还没有写结束标签，就遇到了 </${m[1]}>`,
  ],
  [
    /expected end tag <\/(.+?)> to close start tag <.+?> from line (\d+)/,
    (m) => `第 ${m[2]} 行的 <${m[1]}> 没有写结束标签，文件就结束了`,
  ],
  [/^input contained no data/, () => '文件是空的'],
  [
    /^only whitespace content allowed before start tag/,
    () => '最前面的标签之前有别的文字：删掉它，文件从 <project> 开始',
  ],
  [/^in comment after two dashes/, () => '注释里不能有连着的两个减号 --，换成别的写法'],
  [/^entity reference|^could not resolve entity/, () => '& 在 XML 里要写成 &amp;'],
  [/^Duplicated tag: '(.+?)'/, (m) => `<${m[1]}> 写了两个，合成一个`],
];

const POM: readonly Rule[] = [
  [
    /^'(?:dependencies|dependencyManagement\.dependencies)\.dependency\.version' for (\S+) is missing/,
    (m) =>
      `依赖 ${coordinate(m[1]!)} 没有写版本：补上 <version>，或者在父工程的 dependencyManagement 里登记它`,
  ],
  [
    /^Child module (.+) of .+ does not exist/,
    (m) =>
      `<modules> 里的 ${m[1]!.split(/[/\\]/).at(-1)} 没有对应的目录：<module> 要和子目录的名字一样`,
  ],
  [
    /^Non-resolvable parent POM for .*?: ([^\s:]+):([^\s:]+):pom:([^\s:]+)/,
    (m) =>
      `找不到父工程 ${m[1]}:${m[2]}:${m[3]}：<parent> 里的 groupId、artifactId、version 要和父工程的 pom.xml 完全一样`,
  ],
  [/^Non-resolvable parent POM/, () => '找不到 <parent> 里写的父工程：看看坐标和版本'],
  [
    /^'(?:\w+\.)*dependency\..*' must be unique: (\S+) -> /,
    (m) => `依赖 ${coordinate(m[1]!)} 写了两遍：只留一个 <dependency>`,
  ],
  [/^'parent\.(\w+)' is missing/, (m) => `<parent> 里没有写 <${m[1]}>`],
  [
    /^'(groupId|version)' is missing/,
    (m) => `没有写 <${m[1]}>：自己写上，或者用 <parent> 从父工程继承`,
  ],
  [/^'artifactId' is missing/, () => '没有写 <artifactId>'],
  [
    /^'(?:\w+\.)*(dependency|plugin)\.(\w+)' .*is missing/,
    (m) => `有一个 <${m[1]}> 没有写 <${m[2]}>`,
  ],
  [
    /^'packaging' with value '(.+?)' is invalid. Aggregator projects/,
    () => '写了 <modules> 的工程只负责管理子模块，要写 <packaging>pom</packaging>',
  ],
];

const GOAL: readonly Rule[] = [
  [
    /cyclic reference: .* in the graph (.+)$/,
    (m) =>
      `模块的依赖绕成了一圈：${m[1]!
        .split(' --> ')
        .map((item) => coordinate(item))
        .join(' → ')}。去掉其中一个方向的依赖，两边都要用的代码放进单独的模块`,
  ],
  [
    /^Could not find goal '(.+?)' in plugin (\S+) among available goals (.+)$/,
    (m) =>
      `插件 ${artifactId(m[2]!)} 没有 ${m[1]} 这个目标，有的是 ${m[3]!.replaceAll(', ', '、')}：改 <goal>`,
  ],
  [
    /Unable to parse configuration of mojo (\S+) for parameter (\S+): (.*)$/,
    (m) => {
      const missing =
        /(?:Cannot load implementation hint|ClassNotFoundException:) '?([\w.$]+)/.exec(m[3]!)?.[1];
      const where = `插件 ${artifactId(m[1]!)} 的配置 <${m[2]}> 不对`;
      return missing === undefined
        ? `${where}：看看它的写法和值`
        : `${where}：没有 ${missing.split('.').at(-1)} 这个类，看看 implementation 里的类名`;
    },
  ],
  [
    /^Error resolving version for plugin '(\S+?)'/,
    (m) => `插件 ${artifactId(m[1]!)} 没有写版本，或者名字写错了：补上 <version>`,
  ],
  [
    /release version (\S+) not supported|invalid target release: (\S+)/,
    (m) =>
      `maven.compiler.release（或编译插件的 <release>）写的是 ${m[1] ?? m[2]}，编译器不认识：只写数字，如 21`,
  ],
  [
    /(?:Could not find artifact|the artifact|^dependency:) (\S*(\$\{[^}]+\})\S*)/,
    (m) => `没有定义这个属性：${m[2]}。看看名字和 <properties> 里写的是不是一样`,
  ],
];

function apply(rules: readonly Rule[], text: string): string | undefined {
  for (const [pattern, describe] of rules) {
    const match = pattern.exec(text);
    if (match !== null) return describe(match);
  }
  return undefined;
}

/** pom.xml 里的一处错误。Maven 会说两遍，后一遍前面有文件名，一样的只留一条 */
function describePom(output: string, source: JavaSource): string[] {
  const local = (text: string) => localize(text, source.stage, source.display);
  const describe = (text: string, owner?: string): string => {
    const line = / @ (?:\S+, )?line (\d+)/.exec(text)?.[1];
    const [, file = owner, reason] =
      /^(?:Non-parseable|Non-readable|Invalid|Malformed) POM (.+?pom\.xml): (.*)$/.exec(text) ?? [];
    const original = (reason ?? text)
      .replace(/ @ (?:\S+, )?line \d+.*$/, '')
      .replace(/\s*\(position: .*$|, parser stopped on .*$/, '')
      .replace(/\s*@\s*$/, '');
    const note = reason === undefined ? apply(POM, original) : apply(XML, reason);
    const where = `${local(file ?? 'pom.xml')}${line === undefined ? '' : ` 第 ${line} 行`}：`;
    return note === undefined
      ? `${where}${local(original)}`
      : `${where}${note}\n  Maven 原文：${local(original)}`;
  };
  const found: string[] = [];
  let owner: string | undefined;
  for (const raw of output.split(/\r?\n/)) {
    const text = withoutHelp(raw.replace(/^(?:\[\w+\]\s*)+/, ''));
    const project = /^The project .*\((.+)\) has \d+ errors?$/.exec(text)?.[1];
    if (project !== undefined) owner = project;
    else if (text === '') owner = undefined;
    // 父工程是没下载下来才找不到的（断网、被限流）：pom.xml 没有写错，留给下载失败的说明
    else if (/^Non-resolvable \w+ POM .*Could not transfer /.test(text)) continue;
    else if (owner !== undefined && /^\[ERROR\]\s{2,}/.test(raw)) found.push(describe(text, owner));
  }
  if (found.length === 0) {
    found.push(
      ...mavenErrors(output)
        .split('\n')
        .filter((line) => /^(?:Non-parseable|Non-readable|Invalid|Malformed) POM /.test(line))
        .map((line) => describe(line)),
    );
  }
  return [...new Set(found)];
}

const DECLARED = 'pom.xml 写得对，Maven 能开始构建';

/** pom.xml、插件和依赖写错时的说明；认不出时返回 undefined。编译错误先用 describeCompileFailure。 */
export function describeMavenFailure(output: string, source: JavaSource): Failure | undefined {
  const stack = output.trim();
  const poms = describePom(output, source);
  if (poms.length > 0) {
    const unreadable = /Non-parseable POM|Non-readable POM|Invalid POM|Malformed POM/.test(output);
    return {
      message: unreadable ? 'pom.xml 写错了，Maven 读不懂它' : 'pom.xml 写错了，Maven 没法开始构建',
      expected: unreadable ? 'pom.xml 和起始代码一样能被解析' : DECLARED,
      actual: poms.join('\n'),
      stack,
    };
  }
  const errors = mavenErrors(output).split('\n');
  for (const error of errors) {
    const text = localize(error, source.stage, source.display);
    const note = apply(GOAL, text);
    const release = /(?:release version|target release:) (\d+)\b/.exec(text)?.[1];
    // 课程的工程写的是 21：这样还不认识，是 JDK 太低，不是学习者写错了
    if (note === undefined || (release !== undefined && Number(release) <= 21)) continue;
    return {
      message: 'pom.xml 写错了，Maven 构建不下去',
      expected: DECLARED,
      actual: `${note}\n  Maven 原文：${text}`,
      stack,
    };
  }
  const missing =
    /Could not find artifact (\S+)/.exec(output) ??
    // 中央仓库里没有以这个 groupId 开头的东西时，Maven 不去下载，直接这样说
    /dependency: (\S+) \(\w+\)\s*(?:\[ERROR\]\s*)?prefixes: Path \S+ NOT allowed/.exec(output);
  if (missing !== null) {
    return {
      message: `pom.xml 里写了仓库中不存在的依赖或插件：${missing[1]}`,
      expected: '坐标（groupId、artifactId、version）和官方文档一致',
      actual: localize(mavenErrors(output, 2), source.stage, source.display),
      stack,
    };
  }
  return undefined;
}

/** 用例自己启动的构建：note 是用例写的说明，source 是整个练习的 */
export function describeMavenRun(note: string, run: MavenRun, source: JavaSource): Failure {
  const ownTests = run.shown === '';
  const prefix = ownTests ? '' : `${run.shown}/`;
  const inside = (file: string) => file.startsWith(prefix);
  const nested: JavaSource = {
    stage: run.dir,
    ownTests,
    display: `${source.display}${prefix}`,
    files: new Map(
      [...source.files].flatMap(([file, text]) =>
        inside(file) ? [[file.slice(prefix.length), text] as const] : [],
      ),
    ),
    untouched: new Set(
      [...source.untouched].filter(inside).map((file) => file.slice(prefix.length)),
    ),
  };
  const output = run.output.replaceAll('\r\n', '\n');
  const where = nested.display.replace(/\/$/, '') || '练习目录';
  const expected = `在 ${where} 里运行 mvn ${ownTests ? 'test' : 'package'} 能成功`;
  const absent = [
    ...output.matchAll(/the artifact (\S+) has not been downloaded from it before/g),
  ].map((match) => match[1]!);
  const found =
    describeCompileFailure(output, nested) ??
    describeMavenFailure(output, nested) ??
    (absent.length === 0
      ? undefined
      : {
          message: '用到了本地仓库里没有的依赖或插件，判题时不联网',
          actual: `缺少 ${[...new Set(absent)].join('\n缺少 ')}\n先在 ${where} 里运行一次 mvn ${ownTests ? 'test' : 'package'}。那里也说找不到，就是坐标写错了`,
        });
  const errors = localize(mavenErrors(output), run.dir, nested.display);
  return {
    message:
      found === undefined ? note : `${note}：${(found.message ?? '').replace(/^编译没通过：/, '')}`,
    expected,
    actual:
      found?.actual ?? (errors === '' ? output.trim().split('\n').slice(-6).join('\n') : errors),
    stack: output.trim(),
  };
}
