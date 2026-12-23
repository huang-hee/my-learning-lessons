"""判题用的子进程：升级到最新，读完迁移记录后停在闸门前，等判题放行。"""

import os
import sys
import time
from pathlib import Path

from alembic import command
from sqlalchemy import Engine, event

sys.path.insert(0, os.environ["MIGRATE_TARGET"])
from migration_config import migration_config  # noqa: E402

meeting = Path(os.environ["MIGRATE_MEETING"])
name = sys.argv[1]


def after(
    _conn: object, _cursor: object, statement: str, _values: object, _context: object, _many: bool
) -> None:
    if statement.startswith("SELECT alembic_version.version_num"):
        (meeting / f"read-{name}").touch()
        deadline = time.monotonic() + 60
        while not (meeting / "gate").exists() and time.monotonic() < deadline:
            time.sleep(0.02)


event.listen(Engine, "after_cursor_execute", after)
config = migration_config(os.environ["MIGRATE_URL"])
if (meeting / "versions").exists():
    own = config.get_main_option("version_locations") or str(
        Path(config.get_main_option("script_location") or "") / "versions"
    )
    config.set_main_option("path_separator", "newline")
    config.set_main_option("version_locations", f"{own}\n{meeting / 'versions'}")
print("准备升级", flush=True)
command.upgrade(config, "head")
