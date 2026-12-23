import { readFileSync } from 'node:fs';
import { isAbsolute, normalize } from 'node:path';
import { LESSON_ID_PATTERN } from '@mll/curriculum';
import { z } from 'zod';

export const LANGUAGES = ['typescript', 'python', 'rust', 'java', 'go'] as const;
export const TOOLS = ['node', 'pnpm', 'python', 'uv', 'java', 'maven', 'rust', 'go'] as const;
export const REPORTERS = ['junit', 'cargo', 'go', 'java'] as const;
/** 判题和示例要用的服务，由 @mll/lesson-kit/services 提供（环境变量、本机程序或 Docker） */
export const SERVICES = ['postgres', 'redis'] as const;

export type Tool = (typeof TOOLS)[number];
export type Service = (typeof SERVICES)[number];

/** 各命令允许的占位符；`{report}` 只有判题有，`{port}` 只有示例有。 */
const DEMO_PLACEHOLDERS = ['lesson', 'target', 'tests', 'port'] as const;
const SMOKE_PLACEHOLDERS = ['lesson', 'target', 'tests'] as const;
const TEST_PLACEHOLDERS = ['lesson', 'target', 'tests', 'report'] as const;

const PLACEHOLDER_PATTERN = /\{([^{}]*)\}/g;

const text = z.string().regex(/\S/, '不能为空或只有空白');

/** 相对仓库根的路径：不能是绝对路径，也不能用 `..` 跑到仓库外面。 */
const repoRelativePath = text.refine(
  (value) => !isAbsolute(value) && !normalize(value).split(/[\\/]/).includes('..'),
  '应为相对仓库根的路径，不能是绝对路径或包含 ..',
);

/** 相对课程目录的路径，同样不能跑到课程目录外面。 */
const lessonRelativePath = text.refine(
  (value) => !isAbsolute(value) && !normalize(value).split(/[\\/]/).includes('..'),
  '应为相对课程目录的路径，不能是绝对路径或包含 ..',
);

const command = z.array(text).min(1, '至少要有一个元素：可执行文件名');

/**
 * 课文「动手写」的一步：这一步改完时的代码快照，以及这时应满足的要求条数。
 * 最后一步就是参考答案，不放快照、不列在这里。
 */
const StepSchema = z.strictObject({
  dir: lessonRelativePath,
  passed: z.int().min(0),
});

const DemoSchema = z.strictObject({
  command,
  cwd: text.optional(),
  port: z.int().min(1).max(65535).nullable().optional(),
  needsMockLlm: z.boolean().optional(),
  /** 启动后告诉学习者怎么访问，可以用 {port}；不写时有端口就提示打开 http://localhost:{port}/ */
  hint: text.optional(),
});

/** `pnpm check:lessons` 在参考答案上跑的一条命令：示例，或课里另写的自检脚本。判题不跑示例，示例坏了要靠它发现。 */
const SmokeSchema = z.strictObject({
  /** "demo" 就是运行上面的示例，工作目录和模拟模型都沿用它的 */
  command: z.union([z.literal('demo'), command]),
  cwd: text.optional(),
  needsMockLlm: z.boolean().optional(),
  /** 应该以什么退出码结束，默认 0 */
  exitCode: z.int().min(0).max(255).optional(),
  /** 输出里必须出现的文字：有的示例坏了照样以 0 退出 */
  output: z.array(text).min(1).optional(),
  timeoutMs: z.int().positive().optional(),
});

const TestSchema = z.strictObject({
  command,
  reporter: z.enum(REPORTERS),
  timeoutMs: z.int().positive().optional(),
});

export const LessonJsonSchema = z
  .strictObject({
    $schema: z.string().optional(),
    id: z.string().regex(LESSON_ID_PATTERN, '格式应为「阶段.序号」，如 1.7'),
    title: text,
    language: z.enum(LANGUAGES),
    prerequisites: z.array(z.string().regex(LESSON_ID_PATTERN, '格式应为「阶段.序号」')),
    difficulty: z.int().min(1).max(3),
    toolchain: z.array(z.enum(TOOLS)).min(1),
    /** 这节课的判题或示例要用的服务；start、test、demo 会先检查有没有可用的来源 */
    services: z.array(z.enum(SERVICES)).min(1).optional(),
    demo: DemoSchema,
    smoke: z.array(SmokeSchema).min(1).optional(),
    test: TestSchema,
    paths: z
      .strictObject({
        starter: repoRelativePath.optional(),
        solution: repoRelativePath.optional(),
        tests: repoRelativePath.optional(),
      })
      .optional(),
    steps: z.array(StepSchema).min(1).optional(),
  })
  .superRefine((lesson, ctx) => {
    const check = (
      values: readonly string[],
      allowed: readonly string[],
      path: (string | number)[],
    ) => {
      values.forEach((value, index) => {
        for (const [, name = ''] of value.matchAll(PLACEHOLDER_PATTERN)) {
          if (!allowed.includes(name)) {
            ctx.addIssue({
              code: 'custom',
              path: [...path, index],
              message: `不认识的占位符「{${name}}」，这里可用：${allowed.map((item) => `{${item}}`).join('、')}`,
            });
          }
        }
      });
    };
    check(lesson.demo.command, DEMO_PLACEHOLDERS, ['demo', 'command']);
    if (lesson.demo.cwd !== undefined) check([lesson.demo.cwd], DEMO_PLACEHOLDERS, ['demo', 'cwd']);
    check(lesson.test.command, TEST_PLACEHOLDERS, ['test', 'command']);

    lesson.smoke?.forEach((item, index) => {
      if (item.command !== 'demo') {
        check(item.command, SMOKE_PLACEHOLDERS, ['smoke', index, 'command']);
        if (item.cwd !== undefined) check([item.cwd], SMOKE_PLACEHOLDERS, ['smoke', index, 'cwd']);
        return;
      }
      const problem =
        typeof lesson.demo.port === 'number'
          ? '示例会一直监听端口，不会自己结束，不能写 "demo"'
          : item.cwd !== undefined || item.needsMockLlm !== undefined
            ? '写 "demo" 时沿用示例的 cwd 和 needsMockLlm，不用再写'
            : undefined;
      if (problem !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['smoke', index], message: problem });
      }
    });

    const usesPort = [...lesson.demo.command, lesson.demo.cwd ?? ''].some((arg) =>
      arg.includes('{port}'),
    );
    if (usesPort && (lesson.demo.port === undefined || lesson.demo.port === null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['demo', 'port'],
        message: '示例命令用了 {port}，要写默认端口',
      });
    }
    lesson.services?.forEach((service, index) => {
      if (lesson.services!.indexOf(service) !== index) {
        ctx.addIssue({
          code: 'custom',
          path: ['services', index],
          message: `「${service}」重复了`,
        });
      }
    });
    lesson.steps?.forEach((step, index) => {
      const previous = lesson.steps?.[index - 1];
      if (previous !== undefined && step.passed < previous.passed) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', index, 'passed'],
          message: `后一步满足的要求不能比前一步少（前一步 ${previous.passed} 条）`,
        });
      }
    });
    if (!lesson.test.command.some((arg) => arg.includes('{report}'))) {
      const format =
        lesson.test.reporter === 'junit'
          ? 'JUnit XML'
          : lesson.test.reporter === 'cargo'
            ? 'Cargo 报告'
            : '判题报告';
      ctx.addIssue({
        code: 'custom',
        path: ['test', 'command'],
        message: `reporter 为 ${lesson.test.reporter} 时，判题命令要把 ${format} 写到 {report}`,
      });
    }
  });

export type LessonJson = z.infer<typeof LessonJsonSchema>;
export type LessonStep = z.infer<typeof StepSchema>;

export interface LessonJsonIssue {
  path: string;
  message: string;
}

export type LessonJsonResult =
  { ok: true; lesson: LessonJson } | { ok: false; issues: LessonJsonIssue[] };

export function validateLessonJson(data: unknown): LessonJsonResult {
  const parsed = LessonJsonSchema.safeParse(data, { error: z.locales.zhCN().localeError });
  if (parsed.success) return { ok: true, lesson: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  };
}

/** 读取并校验 lesson.json；文件不存在、不是 JSON、字段不对都作为 issues 返回，不抛错。 */
export function readLessonJson(filePath: string): LessonJsonResult {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (error) {
    const reason =
      (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? '文件不存在'
        : `无法读取或解析：${error instanceof Error ? error.message : String(error)}`;
    return { ok: false, issues: [{ path: '', message: reason }] };
  }
  return validateLessonJson(data);
}
