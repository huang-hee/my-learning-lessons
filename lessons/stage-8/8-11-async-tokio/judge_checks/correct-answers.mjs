// 判题自检：风格不同的正确写法都要满分。
//
// 不在判题范围内（判题只跑 tests/），改了判题之后在仓库根目录单独运行，参数是每种写法判几遍，后面可以再写标题里的几个字，只判那几种：
//   node lessons/stage-8/8-11-async-tokio/judge_checks/correct-answers.mjs 5
// 写错了的写法放在 wrong/cases.json。变体由参考答案替换几处生成。
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargoAdapter } from '../../../../packages/lesson-cli/src/reporters/cargo.ts';

const LESSON = fileURLToPath(new URL('..', import.meta.url));
const JUDGE = fileURLToPath(
  new URL('../../../../packages/lesson-cli/src/cargo.ts', import.meta.url),
);

const FETCH = '            let result = fetch_policy(&client, &url).await;\n';
const SHUTDOWN =
  '                tasks.shutdown().await;\n                return Err(BatchError::Cancelled);\n';

/** 抓完以后，把正文交给 `work` 处理 */
const processed = (work) => [
  [
    FETCH,
    `            let result = match fetch_policy(&client, &url).await {
                Ok(text) => Ok(${work}),
                Err(error) => Err(error),
            };
`,
  ],
];

const VARIANTS = {
  参考答案: [],
  '抓完用 spawn_blocking 处理正文，很快做完': processed(
    'tokio::task::spawn_blocking(move || text.trim().to_owned()).await.expect("处理正文")',
  ),
  '抓完用 spawn_blocking 处理正文，花 5 毫秒': processed(
    `tokio::task::spawn_blocking(move || {
                    std::thread::sleep(std::time::Duration::from_millis(5));
                    text.trim().to_owned()
                })
                .await
                .expect("处理正文")`,
  ),
  '抓完用另一条线程计算，再用通道送回': processed(
    `{
                    let (send, receive) = oneshot::channel();
                    std::thread::spawn(move || send.send(text.trim().to_owned()));
                    receive.await.expect("计算结果")
                }`,
  ),
  '取消后用 spawn_blocking 写日志': [
    [
      SHUTDOWN,
      `                tasks.shutdown().await;
                tokio::task::spawn_blocking(|| {
                    std::thread::sleep(std::time::Duration::from_millis(5));
                    eprintln!("批次已取消");
                })
                .await
                .expect("写日志");
                return Err(BatchError::Cancelled);
`,
    ],
  ],
  'abort_all 之后用 join_next 收完': [
    [
      SHUTDOWN,
      `                tasks.abort_all();
                while tasks.join_next().await.is_some() {}
                return Err(BatchError::Cancelled);
`,
    ],
  ],
  '每次抓取限时 2 秒': [
    ['    Transport,\n}', '    Transport,\n    TimedOut,\n}'],
    [
      FETCH,
      `            let limit = std::time::Duration::from_secs(2);
            let result = tokio::time::timeout(limit, fetch_policy(&client, &url))
                .await
                .unwrap_or(Err(FetchError::TimedOut));
`,
    ],
  ],
};

const times = Number(process.argv[2] ?? 1);
const words = process.argv.slice(3);
const work = realpathSync(mkdtempSync(join(tmpdir(), 'mll-8-11-correct-')));
let failed = 0;
try {
  for (const [title, edits] of Object.entries(VARIANTS)) {
    if (words.length > 0 && !words.some((word) => title.includes(word))) continue;
    const target = join(work, 'answer');
    rmSync(target, { recursive: true, force: true });
    cpSync(join(LESSON, 'solution'), target, {
      recursive: true,
      filter: (path) => basename(path) !== 'target',
    });
    const file = join(target, 'src/lib.rs');
    let source = readFileSync(file, 'utf8');
    for (const [find, replace] of edits) {
      if (source.split(find).length !== 2)
        throw new Error(`${title}：参考答案里没有唯一的「${find}」`);
      source = source.replace(find, () => replace);
    }
    writeFileSync(file, source);

    let passed = 0;
    for (let round = 0; round < times; round += 1) {
      const report = join(work, 'report.json');
      rmSync(report, { force: true });
      spawnSync('node', [JUDGE, target, join(LESSON, 'tests'), report], { stdio: 'ignore' });
      const missed = cargoAdapter.read(report).filter((item) => !item.passed);
      if (missed.length === 0) passed += 1;
      for (const item of missed) {
        console.log(`  ✗ ${item.name}\n    ${item.message ?? ''}\n    ${item.actual ?? ''}`);
      }
    }
    if (passed < times) failed += 1;
    console.log(`${passed === times ? '✓' : '✗'} ${title}：${times} 遍里 ${passed} 遍满分`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exitCode = failed === 0 ? 0 : 1;
