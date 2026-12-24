// 没有 lsof 时，判题查不出端口是谁在监听：网关和别的服务撞上同一个端口，请求可能发给了那个服务，
// 用例没过却看不出原因。这里找撞端口的迹象，找到时在失败说明里补一句。
// 有 lsof 时，startGateway 就绪后已经确认过、换过端口，不需要这一句。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { beforeEach, onTestFailed, onTestFinished } from 'vitest';

interface Service {
  /** 说明里怎么称呼它 */
  what: string;
  port: number;
  /** 从这个服务自己看，端口像不像被别的程序占着 */
  looksTaken?: (() => Promise<boolean>) | undefined;
  /** 在用例里启动的，下一条用例开始时就和它无关了 */
  ofTest: boolean;
  released: boolean;
  release: () => void;
}

/** 当前用例用到的服务，包括 beforeAll 里启动、几条用例共用的 */
const services = new Set<Service>();
let testing = false;
process.on('exit', () => {
  for (const service of services) service.release();
});

/**
 * 登记一个服务用的端口，返回停用时调用的函数。
 * 几个测试文件各在自己的进程里，登记写成本次运行目录里的文件：同一个端口登记了两次，就是两个服务撞上了。
 * 没撞上的那个服务自己没有异常，它的用例被另一边的请求打乱时，只能从这里看出来
 */
export function claimPort(
  what: string,
  port: number,
  looksTaken?: () => Promise<boolean>,
): () => void {
  const owned = writeClaim(port);
  const service: Service = {
    what,
    port,
    looksTaken,
    ofTest: testing,
    released: false,
    release: () => {
      if (service.released) return;
      service.released = true;
      if (owned) rmSync(claimPath(port)!, { force: true });
    },
  };
  services.add(service);
  return service.release;
}

/** 换端口重试时，之前那个端口和用例的结果无关了 */
export function forgetPort(port: number): void {
  for (const service of services) if (service.port === port) services.delete(service);
}

function claimPath(port: number, suffix = ''): string | undefined {
  const dir = process.env['CONTRACT_RUN_DIR'];
  return dir === undefined || !isAbsolute(dir) ? undefined : join(dir, 'ports', `${port}${suffix}`);
}

/** 登记成功返回 true；已经有服务登记了这个端口时，留下撞上的记号，两边都看得到 */
function writeClaim(port: number): boolean {
  const path = claimPath(port);
  if (path === undefined) return false;
  mkdirSync(join(path, '..'), { recursive: true });
  try {
    writeFileSync(path, '', { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    writeFileSync(claimPath(port, '.clash')!, '');
    return false;
  }
}

async function clashed({ port, looksTaken }: Service): Promise<boolean> {
  const mark = claimPath(port, '.clash');
  return (mark !== undefined && existsSync(mark)) || (await looksTaken?.()) === true;
}

let lsofMissing: boolean | undefined;

/** Windows 用系统自带的 netstat 查，不靠 lsof。装没装在判题途中不会变，每个测试进程只查一次 */
function cannotSeeOwner(): boolean {
  if (process.platform === 'win32') return false;
  lsofMissing ??= spawnSync('lsof', ['-v']).error !== undefined;
  return lsofMissing;
}

function clashNote({ what, port }: Service): string {
  return (
    `这条没过也可能是撞了端口，不是代码的问题：${what}的端口 ${port} 可能同时被别的程序用着，请求发错了地方。` +
    '这台电脑没有 lsof 命令，判题确认不了端口是谁在用。先重新判一次，结果还是一样再查代码；' +
    '装上 lsof 以后，判题遇到这种情况会自己换端口'
  );
}

/** 补在「期望」前面：判题命令把那之前的内容当作说明 */
function withNote(message: string, note: string): string {
  const at = message.search(/^期望：/m);
  return at === -1 ? `${message}\n${note}` : `${message.slice(0, at)}${note}\n${message.slice(at)}`;
}

beforeEach(() => {
  for (const service of services) if (service.ofTest) services.delete(service);
  testing = true;
  onTestFinished(() => void (testing = false));
  // 在 onTestFinished 之后执行：这条用例启动的网关已经停了，端口上还有人监听就是别的程序
  onTestFailed(async ({ task }) => {
    const error = task.result?.errors?.[0];
    if (error === undefined || !cannotSeeOwner()) return;
    for (const service of services) {
      if (!(await clashed(service))) continue;
      const { message, stack } = error;
      error.message = withNote(message, clashNote(service));
      if (stack !== undefined) error.stack = stack.replace(message, () => error.message);
      return;
    }
  });
});
