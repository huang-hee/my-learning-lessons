import csv
from collections.abc import Iterable
from pathlib import Path
from typing import TextIO

from models import AUDIT_COLUMNS, COLUMNS


def clean_orders(sources: Iterable[Path], accepted: TextIO, rejected: TextIO) -> tuple[int, int]:
    csv.writer(accepted).writerow(COLUMNS)
    csv.writer(rejected).writerow(AUDIT_COLUMNS)
    return 0, 0
