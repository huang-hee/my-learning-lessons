import sqlite3
from pathlib import Path

from agent_core.db.migrations import migrate
from agent_core.db.transaction import Database


# region 打开数据库
def open_database(path: str) -> Database:
    """打开数据文件并建表。

    整个进程只有这一个连接，只在事件循环所在的线程里用。
    为什么不放进单独的线程，见 projects/agent-core/python/README.md 的「SQLite 的用法」。
    check_same_thread 保持默认的 True：哪天有人把处理函数写成 def（FastAPI 会放进线程池执行），
    从别的线程用这个连接会立即报错，而不是悄悄地让两个线程的事务交错在一起。
    """
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    # autocommit=True（3.12 起）：sqlite3 模块不再自己在 INSERT 之前偷偷 BEGIN，
    # 事务何时开始、何时提交完全由下面的 transaction() 决定。
    # timeout：数据库被锁时最多等 5 秒再报错，而不是立即失败
    db = sqlite3.connect(path, autocommit=True, timeout=5)
    db.row_factory = sqlite3.Row
    # WAL：读不阻塞写，事件流查库时执行器仍能继续写事件
    db.execute("PRAGMA journal_mode = WAL")
    # SQLite 默认不检查外键，要每个连接单独打开
    db.execute("PRAGMA foreign_keys = ON")
    migrate(db)
    return db


# endregion 打开数据库
