import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * 检查规则的豁免清单：新规则上线时还不达标的课先记在这里，检查对它们只警告，对其他课报错。
 * 清单按「课 + 规则」登记，只减不增：
 * - 清单里的某条规则已经达标，必须删掉这一条，否则报错；
 * - 相对基准版本新增的条目报错。只有基准版本里从没出现过的规则（新上线的规则）可以带着初始名单进来。
 */
const GroupSchema = z.strictObject({
  /** 这些课为什么还不达标 */
  reason: z.string().regex(/\S/, '不能为空'),
  /** 到什么时候必须清空，写成一个能判断的事件，如「第 9 阶段重写合入时」 */
  until: z.string().regex(/\S/, '不能为空'),
  /** 课程编号 → 还没达标的规则 */
  lessons: z.record(z.string(), z.array(z.string()).min(1)),
});

const FileSchema = z.strictObject({
  note: z.string().optional(),
  groups: z.array(GroupSchema),
});

export interface Exemption {
  rules: ReadonlySet<string>;
  reason: string;
  until: string;
}

export type Exemptions = ReadonlyMap<string, Exemption>;

export interface ExemptionsResult {
  exemptions: Exemptions;
  /** 清单本身的问题：格式不对、编号或规则不存在、同一节课登记两次 */
  problems: string[];
}

function parse(text: string): { data?: z.infer<typeof FileSchema>; problems: string[] } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { problems: [`不是合法的 JSON：${(error as Error).message}`] };
  }
  const parsed = FileSchema.safeParse(json, { error: z.locales.zhCN().localeError });
  if (parsed.success) return { data: parsed.data, problems: [] };
  return {
    problems: parsed.error.issues.map(
      (issue) => `${issue.path.map(String).join('.') || '(文件)'}：${issue.message}`,
    ),
  };
}

export function parseExemptions(
  text: string,
  known: { rules: readonly string[]; lessonIds: ReadonlySet<string> },
): ExemptionsResult {
  const { data, problems } = parse(text);
  const exemptions = new Map<string, Exemption>();
  for (const group of data?.groups ?? []) {
    for (const [id, rules] of Object.entries(group.lessons)) {
      if (!known.lessonIds.has(id)) problems.push(`课程总表里没有 ${id}`);
      if (exemptions.has(id)) problems.push(`${id} 登记了两次，合并成一条`);
      for (const rule of rules) {
        if (!known.rules.includes(rule)) {
          problems.push(`${id} 的规则「${rule}」不存在，可用：${known.rules.join('、')}`);
        }
      }
      exemptions.set(id, { rules: new Set(rules), reason: group.reason, until: group.until });
    }
  }
  return { exemptions, problems };
}

/** 清单文件不存在时当作空清单：全部课都要达标 */
export function loadExemptions(
  path: string,
  known: { rules: readonly string[]; lessonIds: ReadonlySet<string> },
): ExemptionsResult {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { exemptions: new Map(), problems: [] };
    }
    throw error;
  }
  return parseExemptions(text, known);
}

export interface Triage<T> {
  /** 清单里没有登记，要报错 */
  errors: T[];
  /** 登记过，只警告 */
  warnings: T[];
  /** 登记过但已经达标的规则，要从清单里删掉 */
  stale: string[];
}

/** 把一节课的发现按清单分成报错、警告，并找出已经达标、该从清单删掉的规则。 */
export function triage<T extends { rule: string }>(
  exemptions: Exemptions,
  lessonId: string,
  findings: readonly T[],
  /** 这次实际检查过的规则；没检查到的不能说它已经达标 */
  checkedRules: readonly string[],
): Triage<T> {
  const exempt = exemptions.get(lessonId)?.rules ?? new Set<string>();
  const found = new Set(findings.map((finding) => finding.rule));
  return {
    errors: findings.filter((finding) => !exempt.has(finding.rule)),
    warnings: findings.filter((finding) => exempt.has(finding.rule)),
    stale: checkedRules.filter((rule) => exempt.has(rule) && !found.has(rule)),
  };
}

/** 相对基准版本新增的条目，写成「编号 规则」。基准版本里从没出现过的规则不算。 */
export function addedExemptions(current: Exemptions, base: Exemptions): string[] {
  const knownRules = new Set([...base.values()].flatMap((entry) => [...entry.rules]));
  return [...current].flatMap(([id, entry]) =>
    [...entry.rules]
      .filter((rule) => knownRules.has(rule) && base.get(id)?.rules.has(rule) !== true)
      .map((rule) => `${id} ${rule}`),
  );
}

/**
 * 从 git 里读清单的基准版本：默认是最近一次提交，本地加了条目、还没提交时就能发现；
 * CI 用环境变量 EXEMPTIONS_BASE 指到这次推送或拉取请求之前的提交。
 * 不在 git 仓库里、基准版本还没有这个文件时返回 undefined，不做比较。
 */
export function baseExemptions(
  repoRoot: string,
  file: string,
  ref: string = process.env['EXEMPTIONS_BASE']?.trim() || 'HEAD',
): Exemptions | undefined {
  const git = spawnSync('git', ['show', `${ref}:${file}`], { cwd: repoRoot, encoding: 'utf8' });
  if (git.error !== undefined || git.status !== 0) return undefined;
  const { data } = parse(git.stdout);
  if (data === undefined) return undefined;
  return new Map(
    data.groups.flatMap((group) =>
      Object.entries(group.lessons).map(([id, rules]): [string, Exemption] => [
        id,
        { rules: new Set(rules), reason: group.reason, until: group.until },
      ]),
    ),
  );
}

/** 读清单并核对它本身：格式、编号、规则名，以及有没有新增条目。返回的 problems 都要报错。 */
export function readExemptions(
  repoRoot: string,
  file: string,
  known: { rules: readonly string[]; lessonIds: ReadonlySet<string> },
): ExemptionsResult {
  const result = loadExemptions(join(repoRoot, file), known);
  const base = baseExemptions(repoRoot, file);
  const added = base === undefined ? [] : addedExemptions(result.exemptions, base);
  return {
    exemptions: result.exemptions,
    problems: [
      ...result.problems,
      ...added.map((entry) => `不能新增豁免「${entry}」：清单只减不增，把这节课改到达标`),
    ],
  };
}
