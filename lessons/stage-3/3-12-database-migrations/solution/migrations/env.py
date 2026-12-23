"""执行迁移前先排队，再限制等表锁的时间。"""

from alembic import context
from database import database_url
from models import Base
from sqlalchemy import create_engine, text
from sqlalchemy.pool import NullPool

# 编号自己定，同一个库的所有迁移入口用同一个
MIGRATION_LOCK = 3120001

raw_url: str = context.config.attributes["database_url"]
engine = create_engine(database_url(raw_url), poolclass=NullPool)
try:
    with engine.connect() as connection:
        context.configure(
            connection=connection, target_metadata=Base.metadata, compare_server_default=True
        )
        with context.begin_transaction():
            connection.execute(text(f"SELECT pg_advisory_xact_lock({MIGRATION_LOCK})"))
            # lock_timeout 也管咨询锁：先排队拿到咨询锁，再限制等表锁的时间
            connection.execute(text("SET LOCAL lock_timeout = '3s'"))
            context.run_migrations()
finally:
    engine.dispose()
