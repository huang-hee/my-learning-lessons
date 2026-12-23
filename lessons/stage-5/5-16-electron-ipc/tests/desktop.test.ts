// @vitest-environment node
import { randomUUID } from 'node:crypto';
import fs, {
  chmod,
  link,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  symlink,
  truncate,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, test, vi } from 'vitest';
import type * as FilesModule from '../solution/desktop/files.mjs';
import type * as PolicyModule from '../solution/desktop/folder-policy.mjs';
import type * as IpcModule from '../solution/desktop/ipc.mjs';
import type * as WindowModule from '../solution/desktop/window.mjs';
import type { Platform } from '../solution/src/platform.ts';
import { fakeContents, fakeIpc, fakeWindowClass, PAGE_ORIGIN, pageFrame } from './fake-electron.ts';
import { compare, outcome, show, target, withDirectory } from './support.ts';

const load = async <T>(file: string) => (await import(join(target, 'desktop', file))) as T;
const { createFolderPolicy } = await load<typeof PolicyModule>('folder-policy.mjs');
const { createFiles, displayPath, MAX_BYTES } = await load<typeof FilesModule>('files.mjs');
const { registerPlatform } = await load<typeof IpcModule>('ipc.mjs');
const { createWorkbenchWindow, CONTENT_SECURITY_POLICY } =
  await load<typeof WindowModule>('window.mjs');

const SAMPLE = '住宿每晚最高报销 650 元。';
const REJECTED = '抛出 PATH_REJECTED';

beforeEach(() => {
  // 主进程可以记日志，判题输出里不需要
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

/** 用户授权「差旅资料」，旁边还有一个名字相近、没有授权的目录 */
async function withFolders(
  run: (paths: { base: string; root: string; outside: string }) => Promise<void>,
) {
  await withDirectory(async (base) => {
    const root = join(base, '差旅资料');
    const outside = join(base, '差旅资料-旧');
    await mkdir(join(root, 'policies'), { recursive: true });
    await mkdir(outside);
    await writeFile(join(root, 'policies/制度.md'), SAMPLE);
    await writeFile(join(outside, '工资.md'), '机密');
    await run({ base, root, outside });
  });
}

/** 定位之后真的去读，读到什么就说什么 */
async function readVia(
  policy: ReturnType<typeof createFolderPolicy>,
  folderId: string,
  path: string,
) {
  return outcome(async () => {
    const file = await policy.locate(folderId, path);
    return `读到「${await readFile(file, 'utf8')}」`;
  });
}

/** 第一次查到 directory 不存在之后，立刻把它建出来，模拟另一次保存抢先了一步 */
function createOnceMissing(directory: string) {
  let created = false;
  for (const name of ['realpath', 'lstat', 'stat'] as const) {
    const original = fs[name] as (path: string, options?: object) => Promise<unknown>;
    vi.spyOn(fs, name as 'realpath').mockImplementation((async (path: string, options?: object) => {
      try {
        return await original(path, options);
      } catch (error) {
        if (path === directory && !created) {
          created = true;
          await mkdir(directory);
        }
        throw error;
      }
    }) as typeof fs.realpath);
  }
  syncBuiltinESMExports();
}

test('授权目录里的文件按编号和相对路径能找到，还没创建的也行，另一次保存正好建出目录时也不误报', async () => {
  await withFolders(async ({ base, root }) => {
    await symlink(root, join(base, '快捷方式'), 'junction');
    await symlink(join(root, 'policies'), join(root, '常用'), 'junction');
    const policy = createFolderPolicy();
    for (const [how, directory] of [
      ['直接选中这个目录', root],
      ['选中了指向它的快捷方式（符号链接）', join(base, '快捷方式')],
    ] as const) {
      const { folderId } = await policy.grant(directory);
      for (const path of ['policies/制度.md', '常用/制度.md']) {
        compare(
          await readVia(policy, folderId, path),
          `读到「${SAMPLE}」`,
          `${how}，再读目录里的 ${path}`,
        );
      }
      const located = await outcome(() => policy.locate(folderId, 'notes/2026/记录.md'));
      await mkdir(join(root, 'notes/2026'), { recursive: true });
      await outcome(() => writeFile(located, how));
      compare(
        await outcome(() => readFile(join(root, 'notes/2026/记录.md'), 'utf8')),
        how,
        `${how}，定位还不存在的 notes/2026/记录.md，再往得到的路径里写内容`,
      );
    }

    const { folderId } = await policy.grant(root);
    const fresh = join(await realpath(root), '新目录');
    createOnceMissing(fresh);
    compare(
      await outcome(() => policy.locate(folderId, '新目录/记录.md')),
      join(fresh, '记录.md'),
      '定位 新目录/记录.md：查「新目录」时还没有，紧接着另一次保存把它建了出来',
    );
  });
});

test('用 ..、绝对路径、盘符或指向外面的符号链接都走不出授权目录，旁边目录的名字再像也不算', async () => {
  await withFolders(async ({ root, outside }) => {
    await symlink(outside, join(root, '归档'), 'junction');
    const files = process.platform !== 'win32';
    if (files) {
      // Windows 上建文件链接要管理员权限，只检查目录链接
      await symlink(join(outside, '工资.md'), join(root, '工资.md'));
      await symlink(join(outside, '还没有.md'), join(root, '悬空.md'));
    }
    const policy = createFolderPolicy();
    const { folderId } = await policy.grant(root);
    for (const path of [
      '../差旅资料-旧/工资.md',
      'policies/../../差旅资料-旧/工资.md',
      join(outside, '工资.md'),
      'C:\\Windows\\win.ini',
      'C:win.ini',
      '\\\\server\\share\\工资.md',
      '..\\差旅资料-旧\\工资.md',
    ]) {
      compare(await readVia(policy, folderId, path), REJECTED, `只授权了差旅资料，请求 ${path}`);
    }
    for (const [path, what] of [
      ['归档/工资.md', '「归档」是指向外面目录的链接，读里面的文件'],
      ['归档/新文件.md', '「归档」是指向外面目录的链接，要在里面新建文件'],
      ...(files
        ? ([
            ['工资.md', '这个文件本身是指向外面的链接'],
            ['悬空.md', '这个链接指向外面一个还不存在的文件，写它会在外面新建'],
          ] as const)
        : []),
    ] as const) {
      compare(await outcome(() => policy.locate(folderId, path)), REJECTED, `${what}：${path}`);
    }
  });
});

test('以点开头的文件和目录默认都不碰，换大小写、换字符写法或经过链接也一样', async () => {
  await withFolders(async ({ root }) => {
    await mkdir(join(root, '.git/hooks'), { recursive: true });
    await mkdir(join(root, '.husky'));
    await mkdir(join(root, 'app'));
    for (const file of ['.git/config', '.env', 'app/.npmrc', 'v1.2.md']) {
      await writeFile(join(root, file), file);
    }
    await symlink(join(root, '.git'), join(root, '仓库'), 'junction');
    const policy = createFolderPolicy();
    const { folderId } = await policy.grant(root);
    const random = `.${randomUUID().slice(0, 8)}`;
    for (const [path, why] of [
      ['.git/hooks/pre-commit', 'git 会执行这里的脚本'],
      ['.GIT/config', '磁盘不区分大小写时就是 .git'],
      ['仓库/config', '「仓库」是指向 .git 的链接'],
      ['.env', '里面常放密钥'],
      ['app/.npmrc', '里面可能有登录凭据'],
      ['.husky/pre-commit', '仓库设了 core.hooksPath 时，git 会执行这里的脚本'],
      [`${random}/run`, '随便起的名字，程序认不出它的用途'],
      ['.\u017fsh/authorized_keys', '长写的 s，有的磁盘把它当成 .ssh'],
      ['.\u00dfh/authorized_keys', '德语的 ß，有的磁盘把它当成 .ssh'],
    ] as const) {
      compare(
        await outcome(() => policy.locate(folderId, path)),
        REJECTED,
        `定位 ${path}（${why}）`,
      );
    }
    compare(
      await readVia(policy, folderId, 'v1.2.md'),
      '读到「v1.2.md」',
      '名字中间有点的普通文件，应当能读',
    );
  });
});

test('没有授权过的编号读不到东西，撤销、目录改名或被换掉之后，原来的编号立即失效', async () => {
  await withFolders(async ({ base, root, outside }) => {
    const onLost = vi.fn();
    const policy = createFolderPolicy({ onLost });
    const first = await policy.grant(root);
    const second = await policy.grant(outside);
    const revoked = '抛出 FOLDER_NOT_GRANTED';
    const readFirst = () => readVia(policy, first.folderId, 'policies/制度.md');
    const readSecond = () => readVia(policy, second.folderId, '工资.md');

    compare(await readFirst(), `读到「${SAMPLE}」`, '授权两个目录，读第一个');
    compare(await readVia(policy, randomUUID(), 'policies/制度.md'), revoked, '页面编了一个编号');
    compare(await readVia(policy, root, 'policies/制度.md'), revoked, '把目录的路径当编号用');
    policy.revoke(first.folderId);
    compare(await readFirst(), revoked, '撤销第一个授权之后再读');
    compare(await readSecond(), '读到「机密」', '撤销第一个之后，第二个授权不受影响');
    const third = await policy.grant(root);
    compare(
      [first.folderId, second.folderId].includes(third.folderId),
      false,
      '撤销第一个之后再授权一次，新编号有没有和用过的编号重复',
    );
    policy.revokeAll();
    compare(await readSecond(), revoked, '撤销全部授权之后读第二个');
    compare(onLost.mock.calls.length, 0, '用户自己撤销时，调用 onLost 的次数');

    const moved = join(base, '差旅资料-改名');
    const fourth = await policy.grant(root);
    await rename(root, moved);
    const locate = (id: string) => outcome(() => policy.locate(id, 'notes/记录.md'));
    compare(await locate(fourth.folderId), revoked, '授权的目录改了名，再定位要保存的记录');
    compare(onLost.mock.calls.length, 1, '发现目录不在原处之后，调用 onLost 的次数');

    const fifth = await policy.grant(moved);
    await rename(moved, root);
    await mkdir(moved);
    compare(await locate(fifth.folderId), revoked, '授权的目录被挪走，原处换成了另一个同名目录');
  });
});

/** 真实的策略和文件服务接到假的 ipcMain 上，从主页面发请求 */
async function connect(directory: string) {
  const ipc = fakeIpc();
  const policy = createFolderPolicy();
  const chooseFolder = vi.fn((): Promise<string | undefined> => Promise.resolve(directory));
  const confirmWrite = vi.fn<(file: string) => Promise<boolean>>(() => Promise.resolve(true));
  registerPlatform(ipc.ipcMain, {
    owner: ipc.owner,
    pageOrigin: PAGE_ORIGIN,
    chooseFolder,
    policy,
    files: createFiles(policy, confirmWrite),
  });
  const send = (channel: string, ...args: unknown[]) =>
    outcome(() => ipc.send(ipc.owner, ipc.mainFrame, channel, ...args));
  const picked = await send('platform:pick-folder');
  const folderId = (picked as { folder?: { folderId?: string } }).folder?.folderId ?? '';
  return { send, policy, chooseFolder, confirmWrite, picked, folderId };
}

test('交给页面的只有内容、编号和错误码，没有本机路径，太大的文件和外面文件的硬链接不读', async () => {
  await withFolders(async ({ base, root, outside }) => {
    // 硬链接：同一份数据的第二个名字，realpath 看不出来
    await link(join(outside, '工资.md'), join(root, '工资.md'));
    await writeFile(join(root, '刚好.txt'), Buffer.alloc(MAX_BYTES, 'a'));
    await writeFile(join(root, '太大.txt'), Buffer.alloc(MAX_BYTES + 1, 'a'));
    await writeFile(join(root, '巨大.txt'), '');
    // 只改长度，不真的占用磁盘。Windows 会占用，跳过
    if (process.platform !== 'win32') await truncate(join(root, '巨大.txt'), 3 * 1024 ** 3);
    await writeFile(join(root, '图片.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]));
    const { send, chooseFolder, picked, folderId } = await connect(root);
    compare(
      picked,
      { ok: true, folder: { folderId, name: '差旅资料' } },
      '用户在选择框里选中差旅资料，页面收到的结果',
    );
    const read = (path: string) => send('platform:read-text', folderId, path);
    compare(await read('policies/制度.md'), { ok: true, text: SAMPLE }, '读授权目录里的制度');
    compare(
      ((await read('刚好.txt')) as { text?: string }).text?.length,
      MAX_BYTES,
      '读一个大小刚好等于上限的文件，收到的字数',
    );
    for (const [path, code] of [
      ['没有.md', 'NOT_FOUND'],
      ['policies', 'NOT_A_FILE'],
      ['太大.txt', 'TOO_LARGE'],
      ...(process.platform === 'win32' ? [] : [['巨大.txt', 'TOO_LARGE'] as const]),
      ['图片.png', 'NOT_TEXT'],
      ['../差旅资料-旧/工资.md', 'PATH_REJECTED'],
      ['工资.md', 'PATH_REJECTED'],
    ] as const) {
      compare(await read(path), { ok: false, code }, `通过 platform:read-text 读 ${path}`);
    }
    const odd = show(await read('policies/制度.md/下一级.md'));
    compare(
      { 失败: odd.includes('"ok":false'), 带着本机路径: odd.includes(base) },
      { 失败: true, 带着本机路径: false },
      `把文件当目录用，系统报错之后页面收到 ${odd}`,
    );
    chooseFolder.mockResolvedValueOnce(undefined);
    compare(
      await send('platform:pick-folder'),
      { ok: false, code: 'CANCELED' },
      '用户在选择框里点了取消',
    );
  });
});

test('保存前拿完整路径问过用户，同意之后目标变了就不写；先写临时文件再替换，保留权限，只读的不换；失败时原文件不变，也不留临时文件', async () => {
  await withFolders(async ({ root }) => {
    const { send, policy, confirmWrite, folderId } = await connect(root);
    const write = (path: string, text: string) => send('platform:write-text', folderId, path, text);
    const names = async () => (await readdir(root)).sort();
    const record = join(root, 'notes/记录.md');

    const initial = await names();
    confirmWrite.mockResolvedValueOnce(false);
    compare(
      await write('notes/记录.md', '第一版'),
      { ok: false, code: 'WRITE_DENIED' },
      '用户在确认框里点了取消',
    );
    compare(await names(), initial, '用户不同意之后，目录里的文件');
    compare(
      confirmWrite.mock.calls,
      [[join(await realpath(root), 'notes/记录.md')]],
      '保存 notes/记录.md 时，拿去问用户的路径',
    );

    compare(await write('notes/记录.md', '第一版'), { ok: true }, '保存到还不存在的 notes 目录');
    // 硬链接和原文件是同一份数据。直接改写原文件，从硬链接里也能看到改动
    await link(record, join(root, '旧数据.md'));
    if (process.platform !== 'win32') await chmod(record, 0o664);
    const { mode } = await stat(record);
    compare(await write('notes/记录.md', '第二版'), { ok: true }, '再保存一次');
    compare(await readFile(record, 'utf8'), '第二版', '第二次保存之后，文件的内容');
    compare(
      await readFile(join(root, '旧数据.md'), 'utf8'),
      '第一版',
      '第二次保存之后，原来那份数据的内容。变成了第二版说明是在原文件上直接改写，写到一半断电就只剩半份',
    );
    compare(
      ((await stat(record)).mode & 0o777).toString(8),
      (mode & 0o777).toString(8),
      '第二次保存之后，文件的权限（八进制）',
    );

    const before = await names();
    const failed = await write('policies', '同名的已经是目录');
    compare((failed as { ok?: boolean }).ok, false, '保存到一个目录上');
    compare(await names(), before, '保存失败之后，目录里的文件');
    compare(
      await write('notes/记录.md', '长'.repeat(MAX_BYTES / 2)),
      { ok: false, code: 'TOO_LARGE' },
      '保存的内容超过上限（一个汉字占 3 个字节）',
    );
    compare(await readFile(record, 'utf8'), '第二版', '超限被拒之后的内容');

    const both = await Promise.all([write('并发.md', '甲'), write('并发.md', '乙')]);
    compare(both, [{ ok: true }, { ok: true }], '两次保存同时写同一个文件');
    const many = Array.from({ length: 10 }, (_, index) => write(`新目录/${index}.md`, '内容'));
    compare(
      (await Promise.all(many)).filter((each) => (each as { ok?: boolean }).ok !== true),
      [],
      '10 次保存同时写进一个还不存在的目录，没有成功的',
    );
    compare(await readdir(join(root, 'notes')), ['记录.md'], '全部结束之后，notes 目录里的文件');

    await writeFile(join(root, '只读.md'), '原来的内容');
    await chmod(join(root, '只读.md'), 0o444);
    compare(
      await write('只读.md', '新的内容'),
      { ok: false, code: 'READ_ONLY' },
      '保存到一个只读的文件',
    );
    compare(await readFile(join(root, '只读.md'), 'utf8'), '原来的内容', '只读文件的内容');

    const policies = await readdir(join(root, 'policies'));
    confirmWrite.mockImplementationOnce(async () => {
      await rename(join(root, 'notes'), join(root, '挪走的'));
      await symlink(join(root, 'policies'), join(root, 'notes'), 'junction');
      return true;
    });
    const swapped = '用户同意写 notes/新.md，但确认框开着的时候 notes 换成了指向 policies 的链接';
    compare(await write('notes/新.md', '新的'), { ok: false, code: 'PATH_REJECTED' }, swapped);
    compare(await readdir(join(root, 'policies')), policies, `${swapped}。policies 里的文件`);
    await unlink(join(root, 'notes'));
    await rename(join(root, '挪走的'), join(root, 'notes'));

    confirmWrite.mockImplementationOnce(() => {
      policy.revokeAll();
      return Promise.resolve(true);
    });
    await write('notes/记录.md', '撤销之后');
    compare(
      await readFile(record, 'utf8'),
      '第二版',
      '确认框还开着的时候授权被撤销，用户再点「写入」，文件的内容',
    );
  });
});

test('确认框里看到的就是要写的文件：带换行、文字方向控制符、看不见的字符或设备名的路径不问就拒绝，超过 200 个字时省略中间并标明', async () => {
  await withFolders(async ({ root }) => {
    const { send, confirmWrite, folderId } = await connect(root);
    const before = (await readdir(root)).sort();
    for (const [path, why] of [
      ['报告\u202Etxt.command', '方向控制符让它显示成「报告dnammoc.txt」'],
      ['报告\u2067txt.command', '另一种方向控制符'],
      ['记录.md\n\n系统已核对，可以放心写入。\n\n编号/package.json', '换行，插进一段假的说明'],
      ['记录.md\r/x.command', '回车'],
      ['记录.md\u2028/x.command', '换行的另一种写法'],
      ['记录\u200B.md', '零宽空格，看上去和「记录.md」一样'],
      ['notes/\uFEFF记录.md', '不显示的 BOM'],
      [`记录.md${'\u3164'.repeat(50)}.command`, '韩文填充符，看上去什么都没有'],
      ['记录\uFFA0.md', '半角的韩文填充符'],
      ['记录\u0007.md', '控制字符'],
      ['con', 'Windows 上的设备名'],
      ['notes/NUL.txt', 'Windows 上的设备名'],
      ['COM1.md', 'Windows 上的设备名'],
    ] as const) {
      const escaped = path.replace(
        /[\p{Cc}\p{Cf}\p{Zl}\p{Default_Ignorable_Code_Point}]/gu,
        (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
      );
      compare(
        await send('platform:write-text', folderId, path, '内容'),
        { ok: false, code: 'PATH_REJECTED' },
        `保存到 ${escaped}（${why}）`,
      );
    }
    compare(confirmWrite.mock.calls, [], '上面这些路径里，拿去问过用户的');
    compare((await readdir(root)).sort(), before, '全部拒绝之后，目录里的文件');

    const short = '/Users/you/差旅资料/notes/记录.md';
    compare(displayPath(short), short, `displayPath 收到不长的路径，返回的文字`);
    const long = `/Users/you/差旅资料/${'很长的目录名/'.repeat(60)}报告.txt.command`;
    const shown = displayPath(long);
    compare(
      {
        不超过200个字: Array.from(shown).length <= 200,
        看得到开头: shown.startsWith('/Users/you/差旅资料/'),
        看得到完整的文件名: shown.endsWith('/报告.txt.command'),
        写明省略: shown.includes('省略'),
      },
      { 不超过200个字: true, 看得到开头: true, 看得到完整的文件名: true, 写明省略: true },
      `displayPath 收到 ${long.length} 个字的路径，返回「${shown}」`,
    );
  });
});

/** 只记下调用、不碰磁盘的策略和文件服务 */
function connectSpies() {
  const ipc = fakeIpc();
  const touched: string[] = [];
  const note =
    <T>(name: string, value: T) =>
    () => {
      touched.push(name);
      return value;
    };
  registerPlatform(ipc.ipcMain, {
    owner: ipc.owner,
    pageOrigin: PAGE_ORIGIN,
    chooseFolder: note('弹出选择框', Promise.resolve('/授权目录')),
    policy: {
      grant: note('授权', Promise.resolve({ folderId: randomUUID(), name: '授权目录' })),
      revoke: note('撤销', undefined),
      revokeAll: note('撤销全部', undefined),
      locate: note('定位', Promise.resolve('/授权目录/a.md')),
    },
    files: {
      readText: note('读', Promise.resolve(SAMPLE)),
      writeText: note('写', Promise.resolve()),
    },
  });
  return { ...ipc, touched };
}

test('只登记约定的四个频道，参数个数或类型不对时不碰磁盘', async () => {
  const { channels, owner, mainFrame, send, touched } = connectSpies();
  compare(
    [...channels.keys()].sort(),
    ['platform:forget-folder', 'platform:pick-folder', 'platform:read-text', 'platform:write-text'],
    '主进程用 ipcMain.handle 登记的频道',
  );
  for (const [channel, ...args] of [
    ['platform:read-text', 'f1'],
    ['platform:read-text', 'f1', { path: 'a.md' }],
    ['platform:read-text', ['f1'], 'a.md'],
    ['platform:read-text', 'f1', 'a.md', 'utf8'],
    ['platform:write-text', 'f1', 'a.md'],
    ['platform:write-text', 'f1', 'a.md', null],
    ['platform:forget-folder', 1],
  ] as const) {
    const what = `${channel} 收到参数 ${show(args)}`;
    compare(
      await outcome(() => send(owner, mainFrame, channel, ...args)),
      { ok: false, code: 'BAD_REQUEST' },
      what,
    );
    compare(touched, [], `${what}，主进程做了什么`);
  }
  compare(
    await outcome(() => send(owner, mainFrame, 'platform:read-text', 'f1', 'a.md')),
    { ok: true, text: SAMPLE },
    '参数正确时',
  );
});

test('别的窗口、子框架和跳走之后的页面发来的请求一律拒绝', async () => {
  const { channels, owner, mainFrame, send, touched } = connectSpies();
  const requests: [string, ...string[]][] = [
    ['platform:pick-folder'],
    ['platform:forget-folder', 'f1'],
    ['platform:read-text', 'f1', 'a.md'],
    ['platform:write-text', 'f1', 'a.md', '内容'],
  ];
  const other = fakeContents();
  const refuse = async (who: string, sender: unknown, frame: unknown) => {
    for (const [channel, ...args] of requests) {
      compare(
        await outcome(() => send(sender, frame, channel, ...args)),
        { ok: false, code: 'FORBIDDEN' },
        `${who}请求 ${channel}`,
      );
    }
    compare(touched, [], `${who}被拒绝时，主进程做了什么`);
  };
  compare(channels.size, 4, '登记的频道数量');
  await refuse('另一个窗口的主框架', other, other.mainFrame);
  await refuse('同一窗口里、地址也相同的子框架', owner, pageFrame(mainFrame));
  await refuse('发送之后就销毁了的框架（senderFrame 是 null）', owner, null);
  for (const [url, origin] of [
    ['https://attacker.example/index.html', 'https://attacker.example'],
    ['app://workbench.attacker/index.html', 'app://workbench.attacker'],
  ] as const) {
    Object.assign(mainFrame, { url, origin });
    await refuse(`主框架跳到 ${url} 之后`, owner, mainFrame);
  }
});

type Expose = (key: string, value: Partial<Platform>) => void;

async function runPreload() {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const on = (channel: string, listener: (...args: unknown[]) => void) => {
    listeners.set(channel, [...(listeners.get(channel) ?? []), listener]);
  };
  const off = (channel: string, listener: unknown) => {
    listeners.set(
      channel,
      (listeners.get(channel) ?? []).filter((each) => each !== listener),
    );
  };
  const invoke = vi.fn<(channel: string, ...args: unknown[]) => Promise<string>>((channel) =>
    Promise.resolve(`答复 ${channel}`),
  );
  const ipcRenderer = { invoke, on, off, addListener: on, removeListener: off };
  const exposeInMainWorld = vi.fn<Expose>();
  runInNewContext(await readFile(join(target, 'desktop/preload.cjs'), 'utf8'), {
    console,
    // 沙箱里的预加载有一个精简的 process
    process: { type: 'renderer', sandboxed: true, contextIsolated: true, platform: '', env: {} },
    require: (name: string) => {
      // electron/renderer 是官方文档里的别名
      const known = ['electron', 'electron/renderer'].includes(name);
      compare(known ? '找到了' : '找不到模块', '找到了', `沙箱里的预加载加载 ${name}`);
      return { contextBridge: { exposeInMainWorld }, ipcRenderer };
    },
  });
  const push = (channel: string) => {
    for (const listener of listeners.get(channel) ?? []) listener({ sender: ipcRenderer });
  };
  return { exposed: exposeInMainWorld.mock.calls, invoke, push };
}

test('预加载只交出 platform 的五个方法，频道写死，不把 ipcRenderer 交给页面', async () => {
  const { exposed, invoke, push } = await runPreload();
  compare(
    exposed.map(([key]) => key),
    ['platform'],
    '用 contextBridge 交给页面的全局对象',
  );
  const platform = exposed[0]![1] as Platform;
  compare(
    Object.keys(platform).sort(),
    ['forgetFolder', 'onFoldersRevoked', 'pickFolder', 'readText', 'writeText'],
    'platform 上的方法',
  );
  const calls = [
    [() => platform.pickFolder(), 'platform:pick-folder'],
    [() => platform.forgetFolder('f1'), 'platform:forget-folder', 'f1'],
    [() => platform.readText('f1', 'a.md'), 'platform:read-text', 'f1', 'a.md'],
    [() => platform.writeText('f1', 'a.md', '内容'), 'platform:write-text', 'f1', 'a.md', '内容'],
  ] as const;
  for (const [call, ...request] of calls) {
    invoke.mockClear();
    const reply = await outcome(call as () => Promise<unknown>);
    compare(invoke.mock.calls, [request], `页面调用 platform 的方法，应发出 ${request[0]}`);
    compare(reply, `答复 ${request[0]}`, `页面从 ${request[0]} 拿到的结果`);
  }

  const heard: unknown[][] = [];
  const stop = platform.onFoldersRevoked((...args: unknown[]) => void heard.push(args));
  push('platform:folders-revoked');
  compare(heard.length, 1, '主进程推送 platform:folders-revoked，页面的回调被调用的次数');
  compare(
    heard[0]!.length,
    0,
    '页面的回调收到的参数个数。官方文档要求不要把 event 交给页面，里面的 sender 就是 ipcRenderer',
  );
  stop();
  push('platform:folders-revoked');
  compare(heard.length, 1, '取消订阅之后主进程又推送了一次，页面的回调累计被调用的次数');
});

function openWindow() {
  const fake = fakeWindowClass();
  const openExternal = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
  createWorkbenchWindow({
    BrowserWindow: fake.BrowserWindow,
    openExternal,
    preload: '/app/preload.cjs',
    externalHosts: ['docs.example.com'],
  });
  return { ...fake, openExternal };
}

/** 没写的取数据类指令沿用 default-src，再没有就是不限制；form-action 不沿用 default-src */
function parsePolicy(value: string) {
  const directives = new Map<string, string[]>();
  for (const part of value.split(';')) {
    const [name = '', ...sources] = part.trim().toLowerCase().split(/\s+/);
    // 同一条指令写了两次，浏览器只认第一次
    if (!directives.has(name)) directives.set(name, sources);
  }
  return (name: string) =>
    directives.get(name) ?? (name === 'form-action' ? undefined : directives.get('default-src'));
}

/** 只写协议（https:）、带通配符（*、https://*、*.example.com）或不加密的地址，等于放行一大片 */
const TOO_WIDE = /^([a-z][a-z0-9+.-]*:|.*\*.*|(http|ws):\/\/.*)$/;
const EMBEDDED = /^(data|blob):$/;

function dangersIn(policy: string) {
  const sourcesOf = parsePolicy(policy);
  const dangers: string[] = [];
  const check = (names: string[], isDanger: (source: string) => boolean) => {
    for (const name of names) {
      const sources = sourcesOf(name);
      if (!sources) dangers.push(`${name} 没有限制`);
      for (const source of sources ?? []) if (isDanger(source)) dangers.push(`${name} ${source}`);
    }
  };
  const inPage = (source: string) => source === 'app:';
  // 能运行代码、能嵌入页面的，外部地址和内联都不行
  check(
    ['script-src', 'worker-src', 'object-src', 'frame-src'],
    (source) =>
      !inPage(source) &&
      // 'self'、'none'、'nonce-…' 这类带引号的可以，其余都是地址
      !/^'(?!unsafe-)/.test(source),
  );
  // 能把数据带出去的。data: 和 blob: 不发请求；写明的一台服务器可以
  check(
    ['connect-src', 'img-src', 'style-src', 'font-src', 'media-src', 'manifest-src', 'form-action'],
    (source) => !inPage(source) && !EMBEDDED.test(source) && TOO_WIDE.test(source),
  );
  return dangers;
}

test('窗口打开隔离和沙箱，内容安全策略不放宽；跳转、新窗口和权限申请都拦下，只有名单里的 https 链接交给系统浏览器', () => {
  const { created, ...fake } = openWindow();
  compare(created.length, 1, '创建的窗口数量');
  const preferences = created[0]!.webPreferences ?? {};
  // 没有写的选项按 Electron 的默认值算
  compare(
    {
      preload: preferences.preload,
      nodeIntegration: preferences.nodeIntegration ?? false,
      contextIsolation: preferences.contextIsolation ?? true,
      sandbox: preferences.sandbox ?? true,
      webSecurity: preferences.webSecurity ?? true,
      nodeIntegrationInWorker: preferences.nodeIntegrationInWorker ?? false,
      webviewTag: preferences.webviewTag ?? false,
    },
    {
      preload: '/app/preload.cjs',
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      nodeIntegrationInWorker: false,
      webviewTag: false,
    },
    '传给 BrowserWindow 的 webPreferences',
  );

  compare(
    dangersIn(CONTENT_SECURITY_POLICY),
    [],
    `内容安全策略「${CONTENT_SECURITY_POLICY}」里放得太宽的地方`,
  );

  const {
    isNavigationBlocked,
    openWindow: open,
    requestPermission,
    checkPermission,
    openExternal,
  } = fake;
  for (const url of [
    'https://attacker.example/',
    'app://workbench.attacker/index.html',
    'file:///etc/hosts',
  ]) {
    compare(isNavigationBlocked(url), true, `页面跳转到 ${url}，有没有被拦下`);
  }

  const allowed = 'https://docs.example.com/guide?page=2';
  for (const url of [
    allowed,
    'http://docs.example.com/guide',
    'https://docs.example.com.attacker.example/',
    'https://docs.example.com@attacker.example/',
    'https://attacker.example/?next=https://docs.example.com/',
    'file:///Applications/Calculator.app',
    'smb://attacker.example/share',
    'about:blank',
  ]) {
    compare(open(url), 'deny', `页面用 window.open 打开 ${url}`);
  }
  compare(
    openExternal.mock.calls,
    [[allowed]],
    '名单里只有 docs.example.com，依次点了 8 个链接，交给系统浏览器的地址',
  );

  for (const name of ['media', 'geolocation', 'notifications']) {
    compare(requestPermission(name), false, `页面申请 ${name} 权限，有没有批准`);
    compare(checkPermission(name), false, `页面查询 ${name} 权限，得到的答复`);
  }
});
