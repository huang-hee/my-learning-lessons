import { describeCompileFailure, type JavaSource } from './java-compile.ts';
import { describeMavenFailure, mavenErrors, type MavenRun } from './java-maven.ts';
import type { CaseResult } from './reporters/types.ts';
import { splitUnsupported } from './reporters/unsupported.ts';

export { mavenErrors };

/** 读懂判题源码和 Maven 的输出，写成给学习者看的说明。编译错误在 java-compile.ts，Maven 的其他错误在 java-maven.ts，运行命令的部分在 java.ts。 */

export interface JavaCase {
  /** 「测试类#方法」，和 lesson-kit-java 写的事件一致 */
  key: string;
  /** 要求：@DisplayName 的内容，没写时是方法名 */
  name: string;
  named: boolean;
}

/** Java 的标识符可以是中文，\w 只认英文 */
const IDENTIFIER = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const CLASS = new RegExp(String.raw`\bclass\s+(${IDENTIFIER})`, 'gu');
/** 前面是点的不算，如 App.class */
const TYPE = new RegExp(
  String.raw`(?<![.\w])(?:class|interface|enum|record)\s+(${IDENTIFIER})\s*[<({\n ]`,
  'gu',
);
const ANNOTATED_METHOD = new RegExp(
  [
    String.raw`((?:@${IDENTIFIER}(?:\.${IDENTIFIER})*(?:\((?:[^()"]|"(?:\\.|[^"\\])*"|\([^()]*\))*\))?\s*)+)`,
    String.raw`(?:(?:public|protected|private|static|final)\s+)*(?:<[^>]+>\s*)?`,
    String.raw`[\p{L}\p{N}_$.<>[\], ?]+\s+(${IDENTIFIER})\s*\(`,
  ].join(''),
  'gu',
);

/** 文件名和类名可以不同，@Nested 的用例也算在外层类上，所以只取不在花括号里的类 */
function topLevelClasses(code: string, pattern = CLASS): { name: string; index: number }[] {
  const plain = code.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'/g, (text) =>
    ' '.repeat(text.length),
  );
  return [...plain.matchAll(pattern)].flatMap(({ index, 1: name = '' }) => {
    const before = plain.slice(0, index);
    const depth = before.split('{').length - before.split('}').length;
    return depth === 0 ? [{ name, index }] : [];
  });
}

/** 从判题源码里列出用例，顺序就是书写顺序。JUnit 默认的执行顺序和书写顺序无关。 */
export function parseJavaCases(source: string): JavaCase[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, '$1');
  const classes = topLevelClasses(code);
  return [...code.matchAll(ANNOTATED_METHOD)].flatMap((match) => {
    const [, annotations = '', method = ''] = match;
    if (!/@(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b/.test(annotations)) {
      return [];
    }
    const label = /@DisplayName\(\s*("(?:\\.|[^"\\])*")\s*\)/.exec(annotations)?.[1];
    const className = classes.findLast(({ index }) => index < match.index)?.name ?? '';
    const key = `${className}#${method}`;
    return [
      label === undefined
        ? { key, name: method, named: false }
        : { key, name: JSON.parse(label) as string, named: true },
    ];
  });
}

/** 编译没通过、pom.xml 写错、依赖坐标写错时的说明；都不是时返回 undefined。 */
export function describeBuildFailure(
  output: string,
  source: JavaSource,
): Pick<CaseResult, 'message' | 'expected' | 'actual' | 'stack'> | undefined {
  return describeCompileFailure(output, source) ?? describeMavenFailure(output, source);
}

/** 下载失败的原因，如「…from/to central (https://…): Connection refused」；没有时返回全部错误 */
export function transferError(output: string): string {
  return /Could not transfer (?:artifact|metadata) .*/.exec(output)?.[0] ?? mavenErrors(output, 2);
}

export interface JavaEvent {
  type: 'start' | 'pass' | 'fail' | 'skip' | 'class' | 'done';
  key: string;
  message?: string;
  expected?: string;
  actual?: string;
  stack?: string;
  maven?: MavenRun;
}

export function parseEvents(text: string): JavaEvent[] {
  return text.split('\n').flatMap((line) => {
    try {
      return line === '' ? [] : [JSON.parse(line) as JavaEvent];
    } catch {
      // 进程被强制结束时，最后一行可能没写完
      return [];
    }
  });
}

/**
 * 把事件合成每条要求的结果。参数化用例有好几次运行，有一次不通过就算不通过，用第一次的说明。
 * unfinished 是开始了却没有结果的用例：测试进程在它运行时退出了。
 */
export function collectResults(events: readonly JavaEvent[]): {
  results: Map<string, Omit<CaseResult, 'name'>>;
  unfinished: string | undefined;
} {
  const results = new Map<string, Omit<CaseResult, 'name'>>();
  let running: string | undefined;
  for (const { type, key, message, expected, actual, stack } of events) {
    if (type === 'start') running = key;
    if (type === 'start' || type === 'done' || type === 'class') continue;
    if (running === key) running = undefined;
    if (results.get(key)?.passed === false && results.get(key)?.skipped !== true) continue;
    if (type === 'fail') {
      const details = { message, expected, actual, stack };
      const given = Object.entries(details).filter(([, value]) => value !== undefined);
      results.set(key, { passed: false, ...Object.fromEntries(given) });
    } else if (type === 'skip') {
      const unsupported = splitUnsupported(message);
      results.set(
        key,
        unsupported === undefined
          ? { passed: false, skipped: true }
          : { passed: true, unsupported },
      );
    } else results.set(key, { passed: true });
  }
  return { results, unfinished: running };
}

/** 文件里定义的顶层类型，带包名，如 lesson.JobQueue */
export function topLevelTypes(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, '$1');
  const pack = /^\s*package\s+([\w.]+)\s*;/m.exec(code)?.[1];
  return topLevelClasses(code, TYPE).map(({ name }) =>
    pack === undefined ? name : `${pack}.${name}`,
  );
}

/** 每条要求都要有结果：没跑到的说明原因，不能悄悄少几条 */
export function finalResults(
  cases: readonly JavaCase[],
  events: readonly JavaEvent[],
  /** 没跑到的用例为什么没有结论 */
  notRun: Pick<CaseResult, 'message' | 'expected' | 'actual'>,
): CaseResult[] {
  const { results } = collectResults(events);
  const classFailure = events.find((event) => event.type === 'class');
  const known = new Set(cases.map((item) => item.key));
  const listed = cases.map(({ key, name }): CaseResult => {
    const found = results.get(key);
    if (found !== undefined) return { name, ...found };
    if (classFailure === undefined) return { name, passed: false, skipped: true, ...notRun };
    const { message, expected, actual, stack } = classFailure;
    return {
      name,
      passed: false,
      ...(message === undefined ? {} : { message }),
      ...(expected === undefined ? {} : { expected }),
      ...(actual === undefined ? {} : { actual }),
      ...(stack === undefined ? {} : { stack }),
    };
  });
  // 从源码里没认出来的用例（如继承来的）也显示，用方法名
  const others = [...results]
    .filter(([key]) => !known.has(key))
    .map(([key, found]) => ({ name: key.split('#')[1]!, ...found }));
  return [...listed, ...others];
}
