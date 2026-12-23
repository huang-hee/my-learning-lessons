import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mavenIdentity, workspaceIdentity } from '@mll/lesson-cli';
import { listCodeDirs } from '../lesson-files.ts';
import type { CheckIssue, ContentCheck } from '../types.ts';

const SKIPPED = new Set(['node_modules', 'target', '.venv', 'dist']);

/** dir 下全部 pom.xml 相对仓库根的路径，用 / 分隔 */
function listPoms(repoRoot: string, dir: string): string[] {
  const absolute = join(repoRoot, dir);
  if (!existsSync(absolute)) return [];
  return readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED.has(entry.name) ? [] : listPoms(repoRoot, path);
    return entry.name === 'pom.xml' ? [path] : [];
  });
}

/**
 * Java 语言服务打开整个仓库时，标识相同的 Maven 项目只导入一个，其余的查不出类型错误。
 * 起始代码会复制到 workspace，复制以后的标识也要和别处不同。
 */
export const mavenIdentitiesCheck: ContentCheck = {
  name: 'pom.xml 的 groupId:artifactId 全仓唯一',
  run({ repoRoot }) {
    const lessons = (listCodeDirs(repoRoot) ?? []).map((lesson) => lesson.path);
    const files = [...lessons, 'packages', 'projects'].flatMap((dir) => listPoms(repoRoot, dir));
    if (files.length === 0) return { nothingToCheck: '仓库里还没有 pom.xml' };

    const issues: CheckIssue[] = [];
    const owners = new Map<string, string[]>();
    const add = (identity: string, owner: string) =>
      owners.set(identity, [...(owners.get(identity) ?? []), owner]);
    for (const file of files) {
      const identity = mavenIdentity(readFileSync(join(repoRoot, file), 'utf8'));
      if (identity === undefined) {
        issues.push({ location: file, message: '没有写 <artifactId>' });
        continue;
      }
      add(identity, file);
      if (/^lessons\/[^/]+\/[^/]+\/starter\//.test(file)) {
        add(workspaceIdentity(identity), `${file} 复制到 workspace 之后`);
      }
    }
    for (const [identity, [first, ...others]] of owners) {
      if (first === undefined || others.length === 0) continue;
      issues.push({
        location: first,
        message: `${identity} 和 ${others.join('、')} 重复。同一节课的几份各加后缀：起始代码 -starter，参考答案 -solution，快照 -step1，示例 -example-<目录名>，判题 -tests`,
      });
    }
    return issues;
  },
};
