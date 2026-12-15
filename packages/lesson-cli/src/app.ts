import { parseArgs } from 'node:util';
import { doctor } from './commands/doctor.ts';
import { demo, test } from './commands/run.ts';
import { reset, start } from './commands/start.ts';
import type { CliContext } from './context.ts';
import { CliError, ExitCode, type ExitCodeValue } from './exit-codes.ts';
import { describeLesson, levenshtein, publishedLessons } from './lessons.ts';

interface CommandSpec {
  name: string;
  args: string;
  summary: string;
  /** 允许的选项；不在这里的选项一律报错，避免学习者以为生效了 */
  options: readonly string[];
  needsLesson: boolean;
}

export const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'doctor',
    args: '[编号]',
    summary: '检查工具链；不写编号时检查所有已上线课程用到的工具',
    options: ['verbose'],
    needsLesson: false,
  },
  {
    name: 'start',
    args: '<编号>',
    summary: '把起始代码复制到 workspace/<编号>，并准备好编辑器环境',
    options: ['verbose'],
    needsLesson: true,
  },
  {
    name: 'demo',
    args: '<编号>',
    summary: '运行参考答案的示例；--mine 运行自己的代码；--port <端口> 换端口',
    options: ['mine', 'port', 'verbose'],
    needsLesson: true,
  },
  {
    name: 'test',
    args: '<编号>',
    summary: '判题自己的代码；--solution 判参考答案；--starter 判起始代码；--verbose 显示堆栈',
    options: ['solution', 'starter', 'verbose'],
    needsLesson: true,
  },
  {
    name: 'reset',
    args: '<编号>',
    summary: '把自己的代码备份到 workspace/.backup，再恢复成起始代码',
    options: ['verbose'],
    needsLesson: true,
  },
];

export function usage(ctx: Pick<CliContext, 'curriculum'>): string {
  const width = Math.max(...COMMANDS.map((command) => `${command.name} ${command.args}`.length));
  const lines = [
    '用法：pnpm lesson <命令> [编号] [选项]',
    '',
    '命令：',
    ...COMMANDS.map(
      (command) => `  ${`${command.name} ${command.args}`.padEnd(width)}  ${command.summary}`,
    ),
    '',
  ];
  const published = publishedLessons(ctx.curriculum);
  if (published.length > 0) {
    lines.push('已上线的课程：', ...published.map((lesson) => `  ${describeLesson(lesson)}`), '');
  }
  lines.push('所有命令都可以加 --verbose：出错时显示详细的错误堆栈。', '');
  lines.push(`例子：pnpm lesson start ${published[0]?.id ?? '1.7'}`);
  return lines.join('\n');
}

function similarCommand(name: string): string | undefined {
  const [best] = COMMANDS.map((command) => ({ command, distance: levenshtein(name, command.name) }))
    .filter(({ distance }) => distance <= 2)
    .sort((a, b) => a.distance - b.distance);
  return best?.command.name;
}

/** 解析参数并执行命令，返回退出码。不调用 process.exit，方便单测。 */
export async function runCli(argv: readonly string[], ctx: CliContext): Promise<ExitCodeValue> {
  const { out } = ctx;
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        mine: { type: 'boolean' },
        solution: { type: 'boolean' },
        starter: { type: 'boolean' },
        verbose: { type: 'boolean' },
        port: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    out.error(`参数有误：${error instanceof Error ? error.message : String(error)}`);
    out.error('');
    out.error(usage(ctx));
    return ExitCode.usage;
  }

  const { values, positionals } = parsed;
  const [name, input, ...extra] = positionals;
  if (name === undefined || name === 'help' || values.help === true) {
    out.log(usage(ctx));
    return name === undefined && values.help !== true ? ExitCode.usage : ExitCode.ok;
  }

  const command = COMMANDS.find((item) => item.name === name);
  if (command === undefined) {
    const similar = similarCommand(name);
    out.error(
      `没有「${name}」这个命令。${similar === undefined ? '' : `你是不是要用 ${similar}？`}`,
    );
    out.error('');
    out.error(usage(ctx));
    return ExitCode.usage;
  }

  const used = Object.entries(values)
    .filter(([key, value]) => key !== 'help' && value !== undefined)
    .map(([key]) => key);
  const unsupported = used.filter((key) => !command.options.includes(key));
  if (unsupported.length > 0) {
    out.error(`${name} 命令不支持 ${unsupported.map((key) => `--${key}`).join('、')}。`);
    out.error(`  ${name} ${command.args}：${command.summary}`);
    return ExitCode.usage;
  }
  if (command.needsLesson && input === undefined) {
    out.error(
      `${name} 要写课程编号，如 pnpm lesson ${name} ${publishedLessons(ctx.curriculum)[0]?.id ?? '1.7'}`,
    );
    out.error('');
    out.error(usage(ctx));
    return ExitCode.usage;
  }
  if (extra.length > 0) {
    out.error(`多余的参数：${extra.join(' ')}。一次只处理一节课。`);
    return ExitCode.usage;
  }
  if (values.solution === true && values.starter === true) {
    out.error('--solution 和 --starter 只能选一个。');
    return ExitCode.usage;
  }

  let port: number | undefined;
  if (values.port !== undefined) {
    port = Number(values.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      out.error(`--port 应为 1～65535 的整数，实际为「${values.port}」。`);
      return ExitCode.usage;
    }
  }

  try {
    switch (command.name) {
      case 'doctor':
        return doctor(ctx, input);
      case 'start':
        return start(ctx, input!);
      case 'reset':
        return reset(ctx, input!);
      case 'demo':
        return await demo(ctx, input!, {
          mine: values.mine === true,
          ...(port === undefined ? {} : { port }),
        });
      default: {
        const target =
          values.solution === true ? 'solution' : values.starter === true ? 'starter' : 'mine';
        return await test(ctx, input!, { target, verbose: values.verbose === true });
      }
    }
  } catch (error) {
    if (error instanceof CliError) {
      out.error(out.paint('failure', error.message, 'stderr'));
      return error.exitCode;
    }
    // 意料之外的错误多半来自环境（没有权限、磁盘满、文件被占用），给出中文说明，
    // 退出码用 3，不和「判题没通过」的 1 混在一起；堆栈只在 --verbose 时显示
    out.error(out.paint('failure', describeUnexpected(error), 'stderr'));
    if (values.verbose === true && error instanceof Error && error.stack !== undefined) {
      out.error(error.stack);
    } else {
      out.error('加 --verbose 可以看到详细的错误堆栈。');
    }
    return ExitCode.environment;
  }
}

function describeUnexpected(error: unknown): string {
  const { code, path } = (error ?? {}) as NodeJS.ErrnoException;
  const where = path === undefined ? '' : `：${path}`;
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return `没有权限访问文件或目录${where}。检查这个位置的读写权限后重试。`;
    case 'EBUSY':
      return `文件或目录正被其他程序占用${where}。关闭编辑器或终端里打开它的窗口后重试。`;
    case 'ENOSPC':
      return '磁盘空间不足，清理一些空间后重试。';
    default:
      return `命令运行出错：${error instanceof Error ? error.message : String(error)}`;
  }
}
