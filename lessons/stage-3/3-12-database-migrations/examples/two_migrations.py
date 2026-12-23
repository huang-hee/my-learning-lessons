"""两个进程同时把数据库从 0001 升到最新：env.py 不加锁和加锁。"""

import os
import subprocess
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import psycopg
from alembic import command
from sqlalchemy import Engine, event

from examples.support import migration_config, temporary_url, unlocked_config


# region child
def migrate(mode: str, meeting: Path, name: str) -> None:
    """子进程：读完版本号后等一等对方，让冲突每次都出现。真实部署里看时机。"""

    def after(_conn, _cursor, statement, _parameters, _context, _many):  # type: ignore[no-untyped-def]
        if statement.startswith("SELECT alembic_version.version_num"):
            (meeting / name).touch()
            deadline = time.monotonic() + (10 if mode == "unlocked" else 1)
            while len(list(meeting.iterdir())) < 2 and time.monotonic() < deadline:
                time.sleep(0.02)

    event.listen(Engine, "after_cursor_execute", after)
    url = os.environ["MIGRATE_URL"]
    config = unlocked_config(url) if mode == "unlocked" else migration_config(url)
    command.upgrade(config, "head")


# endregion child


# region parent
def race(url: str, mode: str) -> None:
    with TemporaryDirectory() as meeting:
        processes = [
            subprocess.Popen(
                [sys.executable, "-m", "examples.two_migrations", mode, meeting, name],
                env={**os.environ, "MIGRATE_URL": url},
                stderr=subprocess.PIPE,
                encoding="utf-8",
            )
            for name in ("甲", "乙")
        ]
        errors = [process.communicate(timeout=60)[1] for process in processes]
    codes = sorted(process.returncode for process in processes)
    print(f"  两个进程的退出码：{codes}")
    for line in "".join(errors).splitlines():
        if line.startswith("sqlalchemy.exc."):
            print(f"  {line}")
    with psycopg.connect(url) as connection:
        print(f"  版本：{connection.execute('SELECT version_num FROM alembic_version').fetchone()}")


# endregion parent


def main() -> None:
    with temporary_url("0001") as url:
        for mode, label in (("unlocked", "不加锁"), ("locked", "先拿咨询锁")):
            command.downgrade(migration_config(url), "0001")
            print(label)
            race(url, mode)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        migrate(sys.argv[1], Path(sys.argv[2]), sys.argv[3])
    else:
        main()
