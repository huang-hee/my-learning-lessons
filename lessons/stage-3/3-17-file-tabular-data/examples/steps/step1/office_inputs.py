from collections.abc import Iterator
from pathlib import Path

from models import RawRow


def excel_rows(path: Path) -> Iterator[RawRow]:
    return iter(())


def pdf_rows(path: Path) -> Iterator[RawRow]:
    return iter(())
