import { writeFileSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createPackRoom,
  readmeExample,
  run,
  type InstallResult,
  type PackRoom,
} from '../dev/pack.ts';
import { startService } from '../service/server.ts';
import type { SdkErrorCode } from '../solution/src/index.ts';
import { afterAll } from 'vitest';
import { equal, fail, requirement, show, target } from './support.ts';

const ALLOWED = /^(dist\/.+\.(js|d\.ts)|package\.json|CHANGELOG\.md)$/;
/** 不管 files 写了什么，npm 总会把根目录的这几样放进包 */
const ALWAYS = /^(readme|license|licence|copying)(\.[^/]+)?$/i;
const NAME = '@mll/workbench-sdk';
const METHODS = ['ask', 'document', 'documents'];
const CODES: SdkErrorCode[] = [
  'invalid_input',
  'network',
  'timeout',
  'cancelled',
  'http',
  'invalid_response',
];

let room: PackRoom | undefined;
let installed: Promise<InstallResult> | undefined;
afterAll(() => room?.dispose());

/** 两条要求共用一次构建和安装。打包前放进几个不该给出去的文件 */
async function prepare() {
  room ??= createPackRoom(target);
  if (!installed) {
    writeFileSync(join(room.packageDir, '.env'), 'KB_TOKEN=should-not-ship\n');
    mkdirSync(join(room.packageDir, 'tests'), { recursive: true });
    writeFileSync(join(room.packageDir, 'tests', 'client.test.ts'), 'export {};\n');
    installed = room.install();
  }
  const result = await installed;
  if (!result.ok) return fail('构建、打包、安装', '全部成功', result.reason.slice(0, 1500));
  return { room, ...result.value };
}

requirement(
  '打出的包带着构建产物、说明和变更记录，没有源码、测试和密钥文件',
  async () => {
    const { files, room } = await prepare();
    const maps = files.filter((file) => file.endsWith('.map'));
    if (maps.length > 0) {
      fail(
        '包里有源码映射（.map）',
        '构建时不生成：它指向没有进包的 src，设了 inlineSources 还会带上整份源码',
        show(maps),
      );
    }
    const extra = files.filter((file) => !ALLOWED.test(file) && !ALWAYS.test(file));
    if (extra.length > 0) {
      fail(
        '包里有不该给出去的文件',
        '只有 dist 里的 .js 和 .d.ts、package.json、CHANGELOG.md，还有 npm 总会带上的 README、LICENSE',
        show(extra),
      );
    }
    for (const file of ['dist/index.js', 'dist/index.d.ts', 'README.md', 'CHANGELOG.md']) {
      if (!files.includes(file)) fail(`包里没有 ${file}`, `有 ${file}`, show(files));
    }
    const text = (file: string) => readFile(join(room.packageDir, file), 'utf8');
    const { version, engines } = JSON.parse(await text('package.json')) as {
      version?: string;
      engines?: { node?: string };
    };
    if (!engines?.node) fail('package.json 的 engines', '写明需要的 Node 版本', show(engines));
    const source = await text(join('src', 'version.ts'));
    if (!version || !source.includes(`'${version}'`)) {
      fail('src/version.ts 和 package.json 的版本号', '一致', `${show(version)}，${source.trim()}`);
    }
    const changes = await text('CHANGELOG.md');
    if (!changes.includes(version)) {
      fail('CHANGELOG.md', `写着 ${version} 这一版有什么`, show(changes.slice(0, 120)));
    }
    const readme = await text('README.md');
    const missing = [...METHODS, ...CODES].filter(
      (word) => !new RegExp(`\\b${word}\\b`).test(readme),
    );
    if (missing.length > 0) {
      fail(
        'README.md 的方法表和错误表',
        '写到三个方法和六种 code',
        `没有写到 ${missing.join('、')}`,
      );
    }
  },
  60_000,
);

const CONSUMER = `
import { createKnowledgeClient, SdkError, type AskResult, type RefusalReason } from '${NAME}';

const client = createKnowledgeClient({ origin: process.argv[2] ?? '', token: 'demo-travel-reader' });
const reasons: Record<string, string> = { no_evidence: '没有依据', out_of_scope: '不归这里管' };
function label(reason: RefusalReason): string {
  return reason === 'out_of_scope' ? '不归这里管' : (reasons[reason] ?? '其他原因');
}
const result: AskResult = await client.ask({ kbId: 'travel', question: '团建能报销吗？' });
const first = result.status === 'refused' ? label(result.reason) : result.answer;
let code = '';
try {
  await client.document({ kbId: 'travel', docId: 'expense-policy', version: 99 });
} catch (error) {
  if (error instanceof SdkError) code = error.code;
}
const internal = '${NAME}/dist/decode.js';
const reached = await import(internal).then(() => '能导入', () => '不能导入');
console.log(JSON.stringify([first, code, reached]));
`;

requirement(
  '装进别的项目后按包名能用，类型检查通过，README 里的示例也通过，内部文件导入不了',
  async () => {
    const { appDir, room } = await prepare();
    const example = await readmeExample(room.packageDir);
    if (!example?.includes(`'${NAME}'`)) {
      return fail(
        'README.md 里的第一段 ts 代码',
        `一段从 ${NAME} 导入的完整示例`,
        example === undefined ? '没有 ts 代码' : show(example.slice(0, 120)),
      );
    }
    const sources = {
      'consumer.ts': CONSUMER,
      'readme.ts': example,
      'wrong.ts': CONSUMER.replace("question: '团建能报销吗？'", 'question: 3'),
    };
    for (const [file, code] of Object.entries(sources)) writeFileSync(join(appDir, file), code);
    const errors = await room.checkTypes(Object.keys(sources));
    for (const [file, what] of [
      ['consumer.ts', '使用方的代码'],
      ['readme.ts', 'README 里的示例'],
    ] as const) {
      const found = errors.get(file) ?? [];
      if (found.length > 0) fail(`${what}的类型检查`, '没有错误', found.slice(0, 3).join('\n'));
    }
    if (errors.get('wrong.ts')?.length === 0) {
      fail('把 question 写成数字', '类型检查报错', '没有报错，类型声明没有生效');
    }

    const service = await startService();
    try {
      const { ok, output, stdout } = await run(
        process.execPath,
        ['consumer.ts', service.origin],
        appDir,
      );
      if (!ok) fail('在使用方的项目里运行', '正常结束', output.slice(0, 800));
      equal(
        JSON.parse(stdout) as unknown,
        ['不归这里管', 'http', '不能导入'],
        '拒答原因、读不存在的版本、导入包里的 dist/decode.js',
      );
    } finally {
      await service.stop();
    }
  },
  60_000,
);
