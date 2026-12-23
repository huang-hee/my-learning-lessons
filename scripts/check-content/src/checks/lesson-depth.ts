import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Curriculum, Lesson } from '@mll/curriculum';
import { readExemptions, triage, type Exemptions } from '@mll/curriculum/exemptions';
import { readLessonJson } from '@mll/lesson-cli/lesson-json';
import { DOCS_DIR, LESSONS_DIR, listTexts, type LessonText } from '../lesson-files.ts';
import { measureLesson, type LessonMetrics } from '../lesson-metrics.ts';
import type { CheckIssue, ContentCheck } from '../types.ts';

/** 豁免清单：还不达标的课，只减不增 */
export const DEPTH_EXEMPTIONS_FILE = 'scripts/check-content/depth-exemptions.json';

/** 规则名，豁免清单按它登记 */
export const DEPTH_RULES = [
  '小节齐全',
  '学习目标',
  '正文长度',
  '原理长度',
  '原理分节',
  '原理配图',
  '讲解例子',
  '分步',
  '每步条数',
  '常见错误',
  '自测题',
  '代码块长度',
  '图片规格',
  '图片重复',
] as const;
export type DepthRule = (typeof DEPTH_RULES)[number];

/** 课程类型：自测课只有题目和练习，不讲解；实战课给规格、不给完整代码；其余是讲解课 */
export type DepthKind = 'lesson' | 'project' | 'self-check';

/** docs/05-课程编写规范.md「自测课」列出的两节 */
const SELF_CHECK_LESSONS: ReadonlySet<string> = new Set(['0.3', '0.4']);

export interface DepthLimits {
  bodyChars: number;
  principleChars: number;
  principleSections: number;
  principleFigures: number;
  examples: number;
  minSteps: number;
  maxSteps: number;
  mistakes: number;
  minQuizzes: number;
  maxQuizzes: number;
}

/**
 * 各类课的下限。
 *
 * 讲解课按基准课定：第 0～2 阶段和 3.9，共 35 节，不含两节自测课。取基准课里最小的值打九折，
 * 汉字数取到整百，个数取整数。这样基准课全部通过、还有一成余量，比最短的基准课再短一截才报错。
 *
 * | 指标 | 基准课最小值 | 中位数 | 下限 |
 * | --- | --- | --- | --- |
 * | 正文汉字 | 2698（0.2） | 4501 | 2400 |
 * | 原理汉字 | 1106（1.6） | 1947 | 1000 |
 * | 原理下的小节 | 4（1.4、1.6、2.17） | 7 | 3 |
 * | 原理里的图 | 1（0.2、1.3） | 2 | 1 |
 * | 讲解例子 | 4（1.12） | 15 | 3 |
 * | 常见错误 | 5（0.2、2.2） | 6 | 4 |
 * | 自测题 | 6 | 7 | 5 |
 *
 * 实战课的基准只有 1.14、2.19、2.20 三节，正文 8636～13776 字，其中写了整套服务规格。
 * 后面的实战课是换一种语言或在它上面加功能，讲过的部分只回顾并链接，所以不照搬这三节的篇幅，
 * 正文下限取讲解课基准的中位数：一个项目至少要有一节普通讲解课的分量。「规格」「契约测试说明」不计入。
 *
 * 用 `node scripts/check-content/src/depth-report.ts` 可以重新算出基准分布和各课差多少。
 */
export const DEPTH_LIMITS: Record<Exclude<DepthKind, 'self-check'>, DepthLimits> = {
  lesson: {
    bodyChars: 2400,
    principleChars: 1000,
    principleSections: 3,
    principleFigures: 1,
    examples: 3,
    minSteps: 2,
    maxSteps: 4,
    mistakes: 4,
    minQuizzes: 5,
    maxQuizzes: 8,
  },
  project: {
    bodyChars: 4500,
    principleChars: 1000,
    principleSections: 3,
    principleFigures: 1,
    examples: 3,
    minSteps: 3,
    maxSteps: Infinity,
    mistakes: 4,
    minQuizzes: 5,
    maxQuizzes: 8,
  },
};

/** 自测课的题数下限：现有两节都是 15 道，五类问题每类至少 2 道才看得出盲区 */
export const SELF_CHECK_MIN_QUIZZES = 10;

const LESSON_SECTIONS = [
  '为什么需要',
  '原理',
  '动手写',
  '常见错误',
  '自测题',
  '练习',
  '小结',
  '延伸阅读',
];
const PROJECT_SECTIONS = [...LESSON_SECTIONS, '规格', '设计取舍'];
const SELF_CHECK_SECTIONS = ['为什么需要', '自测题', '练习', '小结', '延伸阅读'];

/** 单个代码块的行数上限 */
export const MAX_CODE_LINES = 40;
/** 配图长边的像素下限 */
export const MIN_IMAGE_EDGE = 4000;
/**
 * 讲开发者工具的课用真实界面截图，截图没有出图脚本，尺寸也由窗口决定。
 * 只有这些课里「没有同名 .py 和 .drawio」的 PNG 当截图放行，其他课照样报错。
 */
const SCREENSHOT_LESSONS: ReadonlySet<string> = new Set(['2.16', '5.3', 'R.7']);

export interface DepthFinding extends CheckIssue {
  rule: DepthRule;
}

export function depthKind(lesson: Pick<Lesson, 'id' | 'kind'>): DepthKind {
  return SELF_CHECK_LESSONS.has(lesson.id) ? 'self-check' : lesson.kind;
}

/** 分步信息，取自 lesson.json；读不出来时不核对 */
export interface StepsInfo {
  /** 各步快照满足的条数；没写 steps 时为 undefined */
  passed: number[] | undefined;
  /** 参考答案在课程目录外（共用 projects/ 下的参考实现），课程里放不下分步快照 */
  sharedSolution: boolean;
}

/** 按课程类型核对一篇课文的内容量。规则和数字的来历见 DEPTH_LIMITS。 */
export function findDepthProblems(
  file: string,
  metrics: LessonMetrics,
  kind: DepthKind,
  goals: number,
  steps?: StepsInfo,
): DepthFinding[] {
  const findings: DepthFinding[] = [];
  const add = (rule: DepthRule, message: string, line?: number) =>
    findings.push({
      rule,
      location: line === undefined ? file : `${file}:${line}`,
      message: `【${rule}】${message}`,
    });
  const atLeast = (rule: DepthRule, actual: number, limit: number, what: string, hint: string) => {
    if (actual < limit) {
      add(rule, `${what} ${actual}，至少要 ${limit}，还差 ${limit - actual}。${hint}`);
    }
  };

  const required =
    kind === 'self-check'
      ? SELF_CHECK_SECTIONS
      : kind === 'project'
        ? PROJECT_SECTIONS
        : LESSON_SECTIONS;
  const missing = required.filter((title) => !metrics.sections.includes(title));
  if (missing.length > 0) add('小节齐全', `缺少小节：${missing.join('、')}`);

  if (goals < 3 || goals > 5) {
    add('学习目标', `frontmatter 的 goals 有 ${goals} 条，应为 3～5 条，每条是读完能做到的一件事`);
  }

  for (const code of metrics.code) {
    if (code.lines !== undefined && code.lines > MAX_CODE_LINES) {
      add(
        '代码块长度',
        `引用 ${code.file.replace(/^(?:\.\.\/)+/, '')} 的代码块有 ${code.lines} 行，最多 ${MAX_CODE_LINES} 行：拆成几个 region 分开讲`,
        code.line,
      );
    }
  }

  if (kind === 'self-check') {
    atLeast('自测题', metrics.quizzes, SELF_CHECK_MIN_QUIZZES, '自测题数', '自测课靠题目找盲区');
    return findings;
  }

  const limits = DEPTH_LIMITS[kind];
  atLeast(
    '正文长度',
    metrics.bodyChars,
    limits.bodyChars,
    '正文汉字数（不算代码块、自测题、图注、规格和契约测试说明）',
    '补的是讲解：现象、原因、做法，不是凑字',
  );
  atLeast(
    '原理长度',
    metrics.principleChars,
    limits.principleChars,
    '「原理」的汉字数',
    '每个概念讲清为什么会这样，并和已学过的语言对照',
  );
  atLeast(
    '原理分节',
    metrics.principleSections,
    limits.principleSections,
    '「原理」下的三级标题数',
    '一个小节只讲一件事',
  );
  atLeast(
    '原理配图',
    metrics.principleFigures,
    limits.principleFigures,
    '「原理」里的 <Figure> 数',
    '画出结构或时序，图上的名称和代码一致',
  );
  atLeast(
    '讲解例子',
    metrics.examples,
    limits.examples,
    '讲解用的例子数（「动手写」以外引用的源码，加上标题带「输出」的运行输出）',
    '每个结论都要有能跑的例子和真实输出；只贴练习答案不算讲解',
  );
  atLeast(
    '常见错误',
    metrics.mistakes,
    limits.mistakes,
    '「常见错误」的条数',
    '每条用 <Callout title="看得见的现象">，正文写原因和改法',
  );

  if (metrics.steps.length < limits.minSteps || metrics.steps.length > limits.maxSteps) {
    const range = Number.isFinite(limits.maxSteps)
      ? `${limits.minSteps}～${limits.maxSteps}`
      : `至少 ${limits.minSteps}`;
    add(
      '分步',
      `「动手写」有 ${metrics.steps.length} 步，应为 ${range} 步：每步一个「### 第 N 步：……」标题`,
    );
  }
  if (metrics.quizzes < limits.minQuizzes || metrics.quizzes > limits.maxQuizzes) {
    add(
      '自测题',
      `有 ${metrics.quizzes} 道自测题，应为 ${limits.minQuizzes}～${limits.maxQuizzes} 道`,
    );
  }

  if (steps !== undefined) findStepProblems(metrics, steps, add);
  return findings;
}

function findStepProblems(
  metrics: LessonMetrics,
  steps: StepsInfo,
  add: (rule: DepthRule, message: string) => void,
): void {
  if (steps.passed === undefined) {
    if (!steps.sharedSolution) {
      add(
        '每步条数',
        'lesson.json 没有 steps：把每一步改完的代码放进 examples/steps/，并写上应满足的条数',
      );
    }
    return;
  }
  steps.passed.forEach((passed, index) => {
    const step = metrics.steps[index];
    if (step?.counts.includes(passed) === true || metrics.tableNumbers.includes(passed)) return;
    const wrote =
      step === undefined
        ? '课文没有这一步'
        : step.counts.length === 0
          ? '课文这一步没写条数'
          : `课文这一步写的是 ${[...new Set(step.counts)].join('、')} 条`;
    add('每步条数', `第 ${index + 1} 步：lesson.json 声明满足 ${passed} 条，${wrote}`);
  });
}

// ---------- 配图 ----------

export interface LessonImage {
  lessonId: string;
  /** 相对仓库根的路径 */
  file: string;
  width: number;
  height: number;
  hash: string;
  hasDrawio: boolean;
  /** 出图脚本的内容；没有同名 .py 时为 undefined */
  script: string | undefined;
}

/** PNG 的宽高在文件头的固定位置，不需要图像库 */
function pngSize(data: Buffer): { width: number; height: number } {
  return data.length >= 24 && data.toString('latin1', 1, 4) === 'PNG'
    ? { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
    : { width: 0, height: 0 };
}

function readImages(text: LessonText, lessonId: string): LessonImage[] {
  const dir = join(text.absolute, 'assets');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.png$/i.test(name))
    .sort()
    .map((name) => {
      const data = readFileSync(join(dir, name));
      const base = join(dir, name.replace(/\.png$/i, ''));
      return {
        lessonId,
        file: `${text.path}/assets/${name}`,
        ...pngSize(data),
        hash: createHash('sha256').update(data).digest('hex'),
        hasDrawio: existsSync(`${base}.drawio`),
        script: existsSync(`${base}.py`) ? readFileSync(`${base}.py`, 'utf8') : undefined,
      };
    });
}

/** 配图规格：长边够大、同名源文件齐全；同一张图不能换个名字或换节课再用一次。 */
export function findImageProblems(
  image: LessonImage,
  all: readonly LessonImage[],
  allowScreenshots: boolean,
): DepthFinding[] {
  const findings: DepthFinding[] = [];
  const add = (rule: DepthRule, message: string) =>
    findings.push({ rule, location: image.file, message: `【${rule}】${message}` });

  const isScreenshot = !image.hasDrawio && image.script === undefined && allowScreenshots;
  if (!isScreenshot) {
    const edge = Math.max(image.width, image.height);
    if (edge < MIN_IMAGE_EDGE) {
      add('图片规格', `长边 ${edge}px，至少要 ${MIN_IMAGE_EDGE}px`);
    }
    const missing = [
      ...(image.hasDrawio ? [] : ['.drawio']),
      ...(image.script === undefined ? ['.py'] : []),
    ];
    if (missing.length > 0) add('图片规格', `缺少同名的 ${missing.join('、')}，以后没法改图`);
    if (image.script !== undefined && !image.script.includes('drawio_kit')) {
      add('图片规格', '同名的 .py 没有用 drawio_kit 出图，不能重新生成这张图');
    }
  }

  const same = all.filter((other) => other.hash === image.hash && other.file !== image.file);
  if (same.length > 0) {
    const others = same.map((other) => `${other.lessonId} 的 ${other.file.split('/').at(-1)}`);
    add('图片重复', `和 ${others.join('、')} 是同一张图：一张图只说明一节课里的一件事，重新画`);
  }
  return findings;
}

/** 引用别的课的配图，也算同一张图被多节课共用 */
function findBorrowedFigures(text: LessonText, metrics: LessonMetrics): DepthFinding[] {
  const prefix = `${text.stageSlug}/${text.slug}/`;
  return metrics.figures
    .filter((name) => !name.startsWith(prefix))
    .map((name) => ({
      rule: '图片重复' as const,
      location: text.file,
      message: `【图片重复】引用了别的课的配图 ${name}：给这节课单独画一张`,
    }));
}

// ---------- 汇总 ----------

export interface LessonDepth {
  lesson: Lesson;
  file: string;
  /** 课文解析失败时没有指标 */
  metrics?: LessonMetrics;
  findings: DepthFinding[];
}

function countGoals(source: string): number {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1] ?? '';
  const block = /^goals:[ \t]*\r?\n((?:[ \t]+.*(?:\r?\n|$)|\r?\n)+)/m.exec(frontmatter)?.[1] ?? '';
  return block.match(/^\s*-\s/gm)?.length ?? 0;
}

function readSteps(repoRoot: string, text: LessonText): StepsInfo | undefined {
  const dir = `${LESSONS_DIR}/${text.stageSlug}/${text.slug}`;
  const result = readLessonJson(join(repoRoot, dir, 'lesson.json'));
  if (!result.ok) return undefined; // 由「lesson.json 与课程总表一致」报出
  return {
    passed: result.lesson.steps?.map((step) => step.passed),
    sharedSolution: result.lesson.paths?.solution?.startsWith(`${dir}/`) === false,
  };
}

/** 逐节量出内容指标和不达标的地方，不看豁免清单。只看已上线的课。 */
export function measureAllLessons(repoRoot: string, curriculum: Curriculum): LessonDepth[] {
  const bySlug = new Map(
    curriculum.lessons
      .filter((lesson) => lesson.status === 'published')
      .map((lesson) => [lesson.slug, lesson]),
  );
  const texts = (listTexts(repoRoot) ?? []).flatMap((text) => {
    const lesson = bySlug.get(text.slug);
    return lesson === undefined ? [] : [{ text, lesson }];
  });
  const images = texts.flatMap(({ text, lesson }) => readImages(text, lesson.id));

  return texts.map(({ text, lesson }) => {
    const source = readFileSync(text.fileAbsolute, 'utf8');
    const imageFindings = images
      .filter((image) => image.file.startsWith(`${text.path}/`))
      .flatMap((image) => findImageProblems(image, images, SCREENSHOT_LESSONS.has(lesson.id)));
    let metrics: LessonMetrics;
    try {
      metrics = measureLesson(source, text.fileAbsolute);
    } catch (error) {
      const message = `课文解析失败，无法检查内容：${(error as Error).message}`;
      return {
        lesson,
        file: text.file,
        findings: [{ rule: '小节齐全' as const, location: text.file, message }],
      };
    }
    return {
      lesson,
      file: text.file,
      metrics,
      findings: [
        ...findDepthProblems(
          text.file,
          metrics,
          depthKind(lesson),
          countGoals(source),
          readSteps(repoRoot, text),
        ),
        ...findBorrowedFigures(text, metrics),
        ...imageFindings,
      ],
    };
  });
}

/** 按豁免清单分成报错和警告 */
export function applyDepthExemptions(
  depths: readonly LessonDepth[],
  exemptions: Exemptions,
): { issues: CheckIssue[]; warnings: CheckIssue[] } {
  const issues: CheckIssue[] = [];
  const warnings: CheckIssue[] = [];
  for (const { lesson, findings } of depths) {
    const result = triage(exemptions, lesson.id, findings, DEPTH_RULES);
    issues.push(...result.errors);
    warnings.push(...result.warnings);
    for (const rule of result.stale) {
      issues.push({
        location: DEPTH_EXEMPTIONS_FILE,
        message: `${lesson.id} 的「${rule}」已经达标，从清单里删掉这一条`,
      });
    }
  }
  return { issues, warnings };
}

export const lessonDepthCheck: ContentCheck = {
  name: '课文内容达到下限',
  run({ repoRoot, curriculum }) {
    const depths = measureAllLessons(repoRoot, curriculum);
    if (depths.length === 0) return { nothingToCheck: `${DOCS_DIR} 下还没有已上线的课文` };
    const { exemptions, problems } = readExemptions(repoRoot, DEPTH_EXEMPTIONS_FILE, {
      rules: DEPTH_RULES,
      lessonIds: new Set(curriculum.lessons.map((lesson) => lesson.id)),
    });
    const { issues, warnings } = applyDepthExemptions(depths, exemptions);
    return {
      issues: [
        ...problems.map((message) => ({ location: DEPTH_EXEMPTIONS_FILE, message })),
        ...issues,
      ],
      warnings,
    };
  },
};
