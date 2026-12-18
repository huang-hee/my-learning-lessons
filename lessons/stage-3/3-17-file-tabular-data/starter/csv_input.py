from collections.abc import Iterator
from pathlib import Path

from models import RawRow


def csv_rows(path: Path) -> Iterator[RawRow]:
    return iter(())
