import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadCurriculum } from '@mll/curriculum/node';
import { createLesson, NewLessonError, TEMPLATES, type TemplateName } from './create.ts';

/** pnpm new:lesson <编号> --template <node-ts|react|python> */
const USAGE = `用法：pnpm new:lesson <编号> --template <${TEMPLATES.join('|')}>
  按课程总表生成 lessons/<阶段>/<课程>/：lesson.json、package.json、配置，以及最小的起始代码、参考答案和判题测试。
  课程目录已存在时不覆盖。`;

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options: { template: { type: 'string' } } });
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  process.exit(2);
}
const [id, ...rest] = parsed.positionals;
const template = parsed.values.template;
if (id === undefined || rest.length > 0 || template === undefined) {
  console.error(USAGE);
  process.exit(2);
}

try {
  const created = await createLesson({
    repoRoot,
    curriculum: loadCurriculum(),
    id,
    template: template as TemplateName,
  });
  console.log(`已生成 ${created.lesson.id} ${created.lesson.title}：${created.dir}`);
  for (const file of created.files) console.log(`  ${file}`);
  console.log('');
  console.log('接下来：');
  if (template === 'python') {
    console.log(
      '  1. 按课文改写起始代码、参考答案和判题测试，判题：pnpm lesson test <编号> --solution',
    );
  } else {
    console.log('  1. 在仓库根目录运行 pnpm install，安装新课程的依赖');
    console.log(
      '  2. 按课文改写起始代码、参考答案和判题测试，判题：pnpm lesson test <编号> --solution',
    );
  }
  console.log(
    '  lesson.json 里的 prerequisites、difficulty 按课程大纲填写；课程上线前状态保持 writing',
  );
} catch (error) {
  if (!(error instanceof NewLessonError)) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
