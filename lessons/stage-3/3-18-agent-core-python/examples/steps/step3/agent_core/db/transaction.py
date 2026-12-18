import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager

type Database = sqlite3.Connection


# region 事务
@contextmanager
def transaction(db: Database) -> Iterator[None]:
    """在一个写事务里执行 with 块：全部成功才提交，任何一步抛错都回滚。

    `with db:` 看起来像事务，其实只在退出时提交或回滚，并不会 BEGIN；
    这里自己写 BEGIN IMMEDIATE，一开始就拿写锁，避免两个事务都读完再抢着写时互相等待。

    已经在外层事务里时直接执行，由外层统一提交或回滚。内层抛出的错误必须一直传到外层：
    内层自己接住再继续，外层会把一半成功、一半失败的写入一起提交。
    """
    if db.in_transaction:
        yield
        return
    db.execute("BEGIN IMMEDIATE")
    try:
        yield
    except BaseException:
        # 有些错误发生时 SQLite 已经自己回滚了，
        # 再 ROLLBACK 会报「没有活动的事务」，把真正的原因盖掉。
        # 接 BaseException 而不是 Exception：KeyboardInterrupt 之类打断时也要回滚
        if db.in_transaction:
            db.execute("ROLLBACK")
        raise
    db.execute("COMMIT")


# endregion 事务
