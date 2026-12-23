from collections.abc import Iterator
from pathlib import Path

from models import RawRow


def csv_rows(path: Path, encoding: str | None = None) -> Iterator[RawRow]:
    return iter(())
