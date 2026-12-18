import logging
from pathlib import Path

from examples.playground.clock import read_time


def save_snapshot(path: Path) -> None:
    path.write_text(read_time().isoformat(), encoding="utf-8")
    logging.getLogger(__name__).info("已保存 %s", path.name)
