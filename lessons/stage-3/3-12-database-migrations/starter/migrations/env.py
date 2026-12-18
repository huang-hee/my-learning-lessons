from alembic import context
from database import database_url
from models import Base
from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool

raw_url: str = context.config.attributes["database_url"]
engine = create_engine(database_url(raw_url), poolclass=NullPool)
try:
    with engine.connect() as connection:
        context.configure(
            connection=connection, target_metadata=Base.metadata, compare_server_default=True
        )
        with context.begin_transaction():
            context.run_migrations()
finally:
    engine.dispose()
