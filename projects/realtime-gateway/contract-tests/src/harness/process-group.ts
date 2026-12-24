/** 进程组里还有没有进程。只剩已经退出、等着回收的进程时，macOS 返回 EPERM，也算没有了 */
export function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return !(code === 'ESRCH' || code === 'EPERM');
  }
}
