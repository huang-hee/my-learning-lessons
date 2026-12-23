import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path


class InstanceLockError(Exception):
    """数据文件被占用，或者锁文件本身有问题。"""


SECOND_INSTANCE_EXAMPLE = "PORT=4021 DB_PATH=./data/agent-core-4021.db"
"""另开实例时的示例配置：端口和数据文件都要换。"""


# region 独占数据文件
@contextmanager
def hold_instance_lock(db_path: str) -> Iterator[None]:
    """在 with 块内独占数据文件：同一个数据文件同时只允许一个实例使用。

    第二个实例要是也用这个文件，启动时会把第一个实例正在执行的任务当成「上次没结束的」改成失败。

    做法：另开一个 `<数据文件>.lock` 的 SQLite 文件，用 BEGIN EXCLUSIVE 拿住它的排他锁，一直不提交。
    - 锁是操作系统的文件锁（macOS、Linux 上是 fcntl 记录锁，Windows 上是 LockFileEx），
      随进程存亡：进程崩溃或被强制结束后由操作系统释放，不会留下失效的锁挡住重启。
    - 锁的是另一个文件，主库照常可读，运行时仍能用 sqlite3 命令查看数据。

    写成上下文管理器，是为了让锁的生命周期一眼可见：连接对象没人引用时，
    CPython 会立刻回收它、关闭连接、释放锁，所以不能只调用一下就不管。
    """
    try:
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    except OSError as error:
        raise InstanceLockError(
            f"无法创建数据目录 {Path(db_path).parent}：{error}。请检查 DB_PATH 和目录权限。"
        ) from error
    lock_path = f"{real_path_of(db_path)}.lock"

    try:
        # 等锁最多 0.5 秒：两个实例同时启动时，彼此的加锁过程会短暂冲突，不等的话可能两个都失败；
        # 真被别的实例占着时，等完仍拿不到，再判为冲突
        lock = sqlite3.connect(lock_path, autocommit=True, timeout=0.5)
    except sqlite3.Error as error:
        raise InstanceLockError(
            f"无法打开锁文件 {lock_path}：{error}。"
            "请确认这个位置不是目录，锁文件和所在目录对当前用户可读写。"
        ) from error

    try:
        # 日志放在内存里：这个文件只用来加锁，不需要在磁盘上留下 -journal 文件
        lock.execute("PRAGMA journal_mode = MEMORY")
        lock.execute("BEGIN EXCLUSIVE")
        # 写一次：锁文件只读时 BEGIN 也能成功，但锁并不生效，写入才会报错暴露出来
        lock.execute("PRAGMA user_version = 1")
    except sqlite3.Error as error:
        lock.close()
        raise explain(error, db_path, lock_path) from error

    try:
        yield
    finally:
        lock.close()


# endregion 独占数据文件


def real_path_of(db_path: str) -> Path:
    """数据文件的真实路径。锁文件名由它得来：按传入的路径拼的话，
    通过符号链接指到同一个数据文件的两个实例会各锁各的。
    """
    path = Path(db_path)
    if path.is_symlink() and not path.exists():
        raise InstanceLockError(
            f"DB_PATH {db_path} 是符号链接，但它指向的文件不存在。请改成真实的文件路径。"
        )
    # 第一次启动时数据文件还没创建，resolve() 照样能解析它所在的目录
    return path.resolve()


def explain(error: sqlite3.Error, db_path: str, lock_path: str) -> InstanceLockError:
    """只有「被占用」才是实例冲突，其余错误如实说明，不让学习者朝错误的方向排查。"""
    # 扩展结果码的低 8 位就是主结果码
    code = getattr(error, "sqlite_errorcode", -1) & 0xFF
    if code == sqlite3.SQLITE_BUSY:
        return InstanceLockError(
            f"数据文件 {db_path} 正被另一个实例使用，这个实例不能启动。\n"
            "同时运行两个实例时，给第二个实例指定另一个端口和数据文件，"
            f"如 {SECOND_INSTANCE_EXAMPLE}。"
        )
    if code == sqlite3.SQLITE_READONLY:
        return InstanceLockError(
            f"锁文件 {lock_path} 是只读的，无法用它独占数据文件。请改成可写，或删除它后重新启动。"
        )
    if code == sqlite3.SQLITE_NOTADB:
        return InstanceLockError(
            f"锁文件 {lock_path} 已损坏（不是 SQLite 文件）。"
            "确认没有实例在运行后删除它，再重新启动。"
        )
    return InstanceLockError(f"无法给数据文件 {db_path} 加锁：{error}。")
