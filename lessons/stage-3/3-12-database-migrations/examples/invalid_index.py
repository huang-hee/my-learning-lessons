"""CREATE INDEX CONCURRENTLY 中途失败会留下无效索引：怎么查，怎么收拾，时限为什么管不到。"""

import time
from concurrent.futures import Future, ThreadPoolExecutor

import psycopg
from alembic import command
from psycopg.rows import TupleRow

from examples.support import index_config, temporary_url

type Admin = psycopg.Connection[TupleRow]

WAITING = """
SELECT pid FROM pg_stat_activity
WHERE query LIKE 'CREATE INDEX CONCURRENTLY%' AND wait_event_type = 'Lock'
"""
# region find
INVALID = """
SELECT indexrelid::regclass::text FROM pg_index WHERE NOT indisvalid
"""
# endregion find


def migrate(url: str) -> str:
    try:
        command.upgrade(index_config(url), "head")
    except Exception as error:
        return f"{type(error.__cause__).__name__}，{str(error.__cause__).splitlines()[0]}"
    return "完成"


def run(admin: Admin, sql: str) -> str:
    try:
        admin.execute(sql.encode())
    except psycopg.Error as error:
        return f"{type(error).__name__}，{str(error).splitlines()[0]}"
    return "没有报错"


def report(admin: Admin) -> None:
    names = [name for (name,) in admin.execute(INVALID)]
    print(f"  无效的索引：{'、'.join(names) or '没有'}")


def wait_for_build(admin: Admin) -> int:
    while (row := admin.execute(WAITING).fetchone()) is None:
        time.sleep(0.05)
    pid: int = row[0]
    return pid


# region cancel
def cancelled_build(url: str, admin: Admin, pool: ThreadPoolExecutor) -> None:
    with psycopg.connect(url) as old:
        old.execute("INSERT INTO sessions VALUES ('ses_old', 'owner', '旧事务', now(), now())")
        migration: Future[str] = pool.submit(migrate, url)
        pid = wait_for_build(admin)
        time.sleep(4)
        print(f"  4 秒后还在等旧事务：{wait_for_build(admin) == pid}")
        admin.execute("SELECT pg_cancel_backend(%s)", (pid,))
        print(f"  取消后迁移的结果：{migration.result()}")


# endregion cancel


# region limited
def limited_build(url: str, admin: Admin) -> None:
    with psycopg.connect(url) as old:
        old.execute("INSERT INTO sessions VALUES ('ses_new', 'owner', '旧事务', now(), now())")
        admin.execute("SET lock_timeout = '1s'")
        print(f"  {run(admin, 'CREATE INDEX CONCURRENTLY owner_idx ON sessions (owner_id)')}")
        admin.execute("RESET lock_timeout")


# endregion limited


def main() -> None:
    with (
        temporary_url("0002") as url,
        psycopg.connect(url, autocommit=True) as admin,
        ThreadPoolExecutor() as pool,
    ):
        create = "CREATE INDEX CONCURRENTLY {}sessions_title_idx ON sessions (title)"
        print("① 有个旧事务没结束，建索引等到一半被取消")
        cancelled_build(url, admin, pool)
        report(admin)
        print("② 原样再建一次")
        print(f"  {run(admin, create.format(''))}")
        print("③ 加上 IF NOT EXISTS")
        print(f"  {run(admin, create.format('IF NOT EXISTS '))}")
        report(admin)
        print("④ 先删掉再建：迁移 0003 就是这样写的，直接重跑")
        print(f"  迁移的结果：{migrate(url)}")
        report(admin)
        print("⑤ 换成对整条连接生效的 SET lock_timeout = '1s'")
        limited_build(url, admin)
        report(admin)
        print("⑥ 不删，原地重建")
        print(f"  {run(admin, 'REINDEX INDEX CONCURRENTLY owner_idx')}")
        report(admin)


if __name__ == "__main__":
    main()
