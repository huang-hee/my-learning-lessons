"""加列在等表锁时，后来的查询也被挡住；lock_timeout 让迁移自己放弃。"""

import time
from concurrent.futures import ThreadPoolExecutor

import psycopg
from alembic import command
from alembic.config import Config
from sqlalchemy.exc import OperationalError

from examples.support import migration_config, temporary_url, unlocked_config

COUNT = "SELECT count(*) FROM sessions"
WAITING = "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock'"


def upgrade(config: Config) -> str:
    try:
        command.upgrade(config, "head")
        return "加列完成"
    except OperationalError as error:
        reason = str(error.orig).splitlines()[0]
        return f"放弃，{getattr(error.orig, 'sqlstate', None)} {reason}"


def select(url: str) -> str:
    with psycopg.connect(url) as connection:
        started = time.monotonic()
        connection.execute(COUNT)
        return "马上读到" if time.monotonic() - started < 0.5 else "等了一阵才读到"


def wait_for_waiters(url: str, expected: int) -> None:
    with psycopg.connect(url, autocommit=True) as admin:
        while (row := admin.execute(WAITING).fetchone()) is None or row[0] < expected:
            time.sleep(0.02)


# region queue
def unlimited(url: str, pool: ThreadPoolExecutor) -> None:
    with psycopg.connect(url) as report:
        report.execute(COUNT)
        print("  报表：读过 sessions，事务还没结束")
        migration = pool.submit(upgrade, unlocked_config(url))
        wait_for_waiters(url, 1)
        query = pool.submit(select, url)
        wait_for_waiters(url, 2)
        print("  正在等锁的有 2 个：加列，和后来的普通查询")
        time.sleep(1)
    print("  报表：事务结束")
    print(f"  迁移：{migration.result()}")
    print(f"  普通查询：{query.result()}")


# endregion queue


# region limited
def limited(url: str) -> None:
    with psycopg.connect(url) as report:
        report.execute(COUNT)
        print("  报表：读过 sessions，事务还没结束")
        print(f"  迁移：{upgrade(migration_config(url))}")
        print(f"  普通查询：{select(url)}")
    print("  报表：事务结束")
    print(f"  迁移再执行一次：{upgrade(migration_config(url))}")


# endregion limited


def main() -> None:
    with temporary_url("0001") as url, ThreadPoolExecutor(2) as pool:
        print("不限等锁的时间")
        unlimited(url, pool)
        command.downgrade(migration_config(url), "0001")
        print("SET LOCAL lock_timeout = '3s'")
        limited(url)


if __name__ == "__main__":
    main()
