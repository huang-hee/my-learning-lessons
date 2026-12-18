from pathlib import Path

from alembic.config import Config

HERE = Path(__file__).resolve().parent


def migration_config(raw_url: str) -> Config:
    config = Config()
    config.set_main_option("script_location", str(HERE / "migrations"))
    config.attributes["database_url"] = raw_url
    return config
