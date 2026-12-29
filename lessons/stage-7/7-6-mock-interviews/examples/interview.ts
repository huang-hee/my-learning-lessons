/** 限时模拟面试。到点自动换段，也可以按回车提前换；结束时列出每段用了多久。 */
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { questions as bank } from '../../7-5-python-rag-deploy-deep-dive/examples/questions.ts';
import { reactQuestions } from './react-questions.ts';
import { interviews, roles, schedule, sets } from './scenarios.ts';

function usage(): never {
  console.error(
    '用法：interview.ts --role=frontend|fde --round=1|2 --set=a|b|c [--seconds-per-minute=1～60]',
  );
  process.exit(1);
}

function readOptions() {
  try {
    return parseArgs({
      options: {
        role: { type: 'string', default: 'frontend' },
        round: { type: 'string', default: '1' },
        set: { type: 'string', default: 'a' },
        'seconds-per-minute': { type: 'string', default: '60' },
      },
    }).values;
  } catch (error) {
    // 不认识的参数、漏了参数值，都会走到这里
    console.error(`参数不对：${error instanceof Error ? error.message : String(error)}`);
    return usage();
  }
}
const values = readOptions();

const role = roles.find((name) => name === values.role);
const set = sets.find((name) => name === values.set);
const round = values.round === '1' ? 1 : values.round === '2' ? 2 : undefined;
const scale = Number(values['seconds-per-minute']);
if (!role || !set || !round || !Number.isInteger(scale) || scale < 1 || scale > 60) usage();

const reader = createInterface({ input: stdin, output: stdout });
const lines: string[] = [];
let wake: () => void = () => undefined;
let closed = false;
reader.on('line', (line) => {
  lines.push(line);
  wake();
});
reader.once('SIGINT', () => {
  reader.close();
});
reader.once('close', () => {
  closed = true;
  wake();
});

/** 等一次回车，最多等这么多秒。到点返回 'timeout'，输入 q 或者关掉输入返回 'quit'。 */
async function enter(seconds: number): Promise<'enter' | 'timeout' | 'quit'> {
  const deadline = performance.now() + seconds * 1000;
  for (;;) {
    const line = lines.shift();
    if (line !== undefined) return line.trim() === 'q' ? 'quit' : 'enter';
    if (closed) return 'quit';
    const left = deadline - performance.now();
    if (left <= 0) return 'timeout';
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, left);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}

/** 技术问答：三道题，每题先答，再追问。对照答案留到结束以后看，免得影响下一题。 */
const variation = interviews[role].sets[set];
const picked = variation.questions.map((id) => {
  if (role === 'frontend') {
    const item = reactQuestions.find((candidate) => candidate.id === id);
    return item && { where: `前端 ${id}`, ask: item.question, followUp: item.followUp };
  }
  const item = bank.find((candidate) => candidate.id === id);
  return (
    item && {
      where: `7.5 第 ${id} 题`,
      ask: `${item.title}${item.scenario}${item.evidence}`,
      followUp: item.followUp,
    }
  );
});

const stages = schedule(role, round, set);
const used: string[] = [];
const total = stages.reduce((sum, stage) => sum + stage.minutes, 0);
console.log(
  `${interviews[role].title} · 第 ${round} 轮 · ${set.toUpperCase()} 套，共 ${total} 分钟`,
);
console.log('每段按回车提前结束，输入 q 停下。');

let quit = false;
for (const { title, minutes, prompt } of stages) {
  console.log(`\n[${title} · ${minutes} 分钟] ${prompt}`);
  const begin = performance.now();
  // 技术问答拆成六小段：三道题，每题两分钟，追问一分二十秒
  const parts =
    title === '技术问答'
      ? picked.flatMap((item) =>
          item
            ? [
                { text: `〔${item.where}〕${item.ask}`, seconds: scale * 2 },
                { text: `追问：${item.followUp}`, seconds: (scale * 4) / 3 },
              ]
            : [],
        )
      : [{ text: '', seconds: scale * minutes }];
  for (const part of parts) {
    if (part.text) console.log(part.text);
    const outcome = await enter(part.seconds);
    if (outcome === 'timeout') console.log('时间到。');
    quit = outcome === 'quit';
    if (quit) break;
  }
  const spent = (performance.now() - begin) / 1000 / scale;
  used.push(`${title} ${spent.toFixed(1)}/${minutes} 分`);
  if (quit) break;
}
reader.close();

console.log(`\n实际用时：${used.join('；')}`);
if (!quit) console.log('停笔。照课文的评分表打分，再看参考作答。');
