import csv
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import TextIO

from models import AUDIT_COLUMNS, COLUMNS, DEFAULT_LIMITS, Limits


def clean_orders(
    sources: Iterable[Path],
    accepted: TextIO,
    rejected: TextIO,
    *,
    encodings: Mapping[str, str] | None = None,
    limits: Limits = DEFAULT_LIMITS,
) -> tuple[int, int]:
    csv.writer(accepted).writerow(COLUMNS)
    csv.writer(rejected).writerow(AUDIT_COLUMNS)
    return 0, 0
