import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Java 语言服务用 groupId:artifactId 区分打开的 Maven 项目，重名的只导入一个，
 * 其余的只剩语法检查，类型错误查不出来。所以仓库里每个 pom.xml 的标识都不同。
 */

/** 起始代码的 artifactId 以它结尾，复制到 workspace 时去掉，练习就不会和起始代码重名 */
export const STARTER_SUFFIX = '-starter';

interface Span {
  text: string;
  start: number;
  end: number;
}

type Field = 'groupId' | 'artifactId';

const TAG = /<!--[\s\S]*?-->|<(\/?)([\w.:-]+)[^>]*?(\/?)>/g;

/** 工程自己的 groupId、artifactId 在文件里的位置；parent、依赖和插件里的不算。 */
function ownFields(pom: string): { own: Partial<Record<Field, Span>>; parentGroup?: string } {
  const path: string[] = [];
  const own: Partial<Record<Field, Span>> = {};
  let parentGroup: string | undefined;
  let start = 0;
  for (const match of pom.matchAll(TAG)) {
    const [, closing, name, selfClosing] = match;
    if (name === undefined || selfClosing !== '') continue;
    if (closing === '') {
      path.push(name);
      start = match.index + match[0].length;
      continue;
    }
    const where = path.join('/');
    const text = pom.slice(start, match.index);
    if (where === 'project/groupId' || where === 'project/artifactId') {
      own[name as Field] = { text, start, end: match.index };
    } else if (where === 'project/parent/groupId') {
      parentGroup = text.trim();
    }
    path.pop();
  }
  return { own, ...(parentGroup === undefined ? {} : { parentGroup }) };
}

/** 工程的 groupId:artifactId。没写 groupId 时沿用父工程的；没写 artifactId 时返回 undefined。 */
export function mavenIdentity(pom: string): string | undefined {
  const { own, parentGroup } = ownFields(pom);
  const artifactId = own.artifactId?.text.trim();
  if (artifactId === undefined || artifactId === '') return undefined;
  return `${own.groupId?.text.trim() ?? parentGroup ?? ''}:${artifactId}`;
}

/** 去掉工程自己的标识，用来比较两份 pom.xml 的其余内容。 */
export function withoutMavenIdentity(pom: string): string {
  const spans = Object.values(ownFields(pom).own).sort((a, b) => b.start - a.start);
  return spans.reduce((text, { start, end }) => text.slice(0, start) + text.slice(end), pom);
}

/** 起始代码的标识复制到 workspace 之后变成什么 */
export function workspaceIdentity(identity: string): string {
  return identity.endsWith(STARTER_SUFFIX) ? identity.slice(0, -STARTER_SUFFIX.length) : identity;
}

/** 把复制来的起始代码里 pom.xml 的 artifactId 去掉 -starter。模块之间互相引用的也一起改。 */
export function renameStarterPoms(dir: string): void {
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /(?:^|[\\/])pom\.xml$/.test(file))
    .map((file) => join(dir, file));
  const poms = files.map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  // 只改这几个工程自己的名字：依赖里的 spring-boot-starter 也以 -starter 结尾
  const names = new Set(
    poms
      .map(({ text }) => ownFields(text).own.artifactId?.text.trim())
      .filter((name) => name?.endsWith(STARTER_SUFFIX)),
  );
  for (const { file, text } of poms) {
    const renamed = text.replace(
      /(<artifactId>\s*)([^<\s]+)(\s*<\/artifactId>)/g,
      (whole, open: string, name: string, close: string) =>
        names.has(name) ? open + workspaceIdentity(name) + close : whole,
    );
    if (renamed !== text) writeFileSync(file, renamed);
  }
}
