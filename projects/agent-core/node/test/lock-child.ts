// 子进程：尝试给同一个数据文件加锁，把结果打到标准输出，然后持有锁一段时间
import { acquireInstanceLock, InstanceLockError } from '../src/db/instance-lock.ts';

const [dbPath, holdMs] = process.argv.slice(2);
try {
  const lock = acquireInstanceLock(dbPath ?? '');
  console.log('locked');
  setTimeout(() => lock.release(), Number(holdMs ?? 1000));
} catch (error) {
  console.log(
    error instanceof InstanceLockError ? `refused:${error.message.split('\n')[0]}` : 'error',
  );
}
