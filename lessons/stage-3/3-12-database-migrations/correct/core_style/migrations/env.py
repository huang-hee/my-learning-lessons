"""另一种写法：会话级咨询锁跨过每个迁移各自的事务，等锁时限写进连接参数。"""

import time

from alembic import context
from database import database_url
from models import Base
from sqlalchemy import create_engine, text
from sqlalchemy.pool import NullPool

engine = create_engine(
    database_url(context.config.attributes["database_url"]),
    poolclass=NullPool,
    connect_args={"options": "-c lock_timeout=2500"},
)
with engine.connect() as connection, engine.connect() as guard:
    while not guard.scalar(text("SELECT pg_try_advisory_lock(42)")):
        time.sleep(0.1)
    try:
        context.configure(
            connection=connection,
            target_metadata=Base.metadata,
            compare_server_default=True,
            transaction_per_migration=True,
        )
        with context.begin_transaction():
            context.run_migrations()
    finally:
        guard.execute(text("SELECT pg_advisory_unlock(42)"))
engine.dispose()
