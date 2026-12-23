"""CREATE INDEX CONCURRENTLY 不能放在事务里；autocommit_block 会先提交，咨询锁也跟着放掉。"""

import psycopg
from alembic import command
from sqlalchemy import Engine, event

from examples.support import index_config, migration_config, temporary_url


def main() -> None:
    with temporary_url() as url, psycopg.connect(url, autocommit=True) as admin:

        def watch(_conn, _cursor, statement, _parameters, _context, _many):  # type: ignore[no-untyped-def]
            if statement.startswith(("ALTER TABLE", "CREATE INDEX")):
                held = admin.execute("SELECT 1 FROM pg_locks WHERE locktype = 'advisory'")
                print(f"{statement[:29]}…：咨询锁{'还在' if held.fetchone() else '已经放掉'}")

        command.downgrade(migration_config(url), "0001")
        event.listen(Engine, "before_cursor_execute", watch)
        command.upgrade(index_config(url), "head")
        version = admin.execute("SELECT version_num FROM alembic_version").fetchone()
        print(f"版本：{version}")


if __name__ == "__main__":
    main()
