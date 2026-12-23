from collections.abc import Iterator
from pathlib import Path

from models import DEFAULT_LIMITS, Limits, RawRow


def excel_rows(path: Path, limits: Limits = DEFAULT_LIMITS) -> Iterator[RawRow]:
    return iter(())


def pdf_rows(path: Path) -> Iterator[RawRow]:
    return iter(())
