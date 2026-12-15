import { z } from 'zod';

export const STAGE_ID_PATTERN = /^(?:0|[1-9]\d*|R)$/;
export const LESSON_ID_PATTERN = /^(?:0|[1-9]\d*|R)\.[1-9]\d*$/;
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MILESTONE_ID_PATTERN = /^m[1-9]\d*$/;

/** 补课组的阶段 id：不在主线学习顺序里，按需学习；它的课计入全站 177 节总数，在路线图上单独显示自己的进度。 */
export const REMEDIAL_STAGE_ID = 'R';

const text = (description: string) =>
  z.string().regex(/\S/, '不能为空或只有空白').meta({ description });

export const MilestoneSchema = z.strictObject({
  id: z
    .string()
    .regex(MILESTONE_ID_PATTERN, '格式应为 m1、m2……')
    .meta({ description: '里程碑 id，如 m1' }),
  title: text('里程碑名称，取自课程大纲'),
  afterStage: z.string().meta({ description: '学完哪个阶段达成，取阶段 id' }),
});

export const StageSchema = z.strictObject({
  id: z
    .string()
    .regex(STAGE_ID_PATTERN, '应为不带前导零的数字，或补课组 R')
    .meta({ description: '阶段 id：0～11，补课组为 R；数组顺序即主线顺序' }),
  slug: z
    .string()
    .regex(SLUG_PATTERN, '只能用小写字母、数字和单个连字符')
    .meta({ description: '目录名与路由段：stage-<id>，补课组为 remedial' }),
  title: text('阶段名称'),
  goal: text('学完能做到'),
  direction: text('对应方向'),
  optional: z.boolean().meta({
    description:
      '补课组为 true：按需学习，不在主线顺序里；课程计入全站总节数，在路线图上单独显示进度',
  }),
});

export const LessonKindSchema = z.enum(['lesson', 'project']).meta({
  description: 'lesson 普通课；project 实战课，多「规格、契约测试说明、设计取舍」三节',
});

export const LessonStatusSchema = z.enum(['published', 'writing']).meta({
  description: 'published 可点击；writing 显示「编写中」',
});

export const LessonSchema = z.strictObject({
  id: z
    .string()
    .regex(LESSON_ID_PATTERN, '格式应为「阶段.序号」，如 1.7、R.3')
    .meta({ description: '课程编号，全表唯一' }),
  stage: z.string().meta({ description: '所属阶段 id' }),
  slug: z
    .string()
    .regex(SLUG_PATTERN, '只能用小写字母、数字和单个连字符')
    .meta({ description: '课程目录名与路由段，以编号开头，如 1-7-minimal-chat' }),
  title: text('课程名，与课程大纲一致'),
  summary: text('讲什么'),
  deliverable: text('练习产物'),
  kind: LessonKindSchema,
  status: LessonStatusSchema,
});

export const CurriculumSchema = z
  .strictObject({
    // 只给编辑器定位 Schema 用，加载时忽略
    $schema: z.string().optional(),
    version: z.literal(1).meta({ description: '结构版本' }),
    milestones: z.array(MilestoneSchema),
    stages: z.array(StageSchema).min(1),
    lessons: z.array(LessonSchema).min(1).meta({
      description: '数组顺序即课程顺序；上一节 / 下一节、路线图、侧边栏都按它排序',
    }),
  })
  .meta({
    title: '课程总表',
    description: '阶段、里程碑和全部课程的唯一来源，站点、课程命令、检查脚本共用',
  });

export type Milestone = z.infer<typeof MilestoneSchema>;
export type Stage = z.infer<typeof StageSchema>;
export type LessonKind = z.infer<typeof LessonKindSchema>;
export type LessonStatus = z.infer<typeof LessonStatusSchema>;
export type Lesson = z.infer<typeof LessonSchema>;
export type Curriculum = z.infer<typeof CurriculumSchema>;
