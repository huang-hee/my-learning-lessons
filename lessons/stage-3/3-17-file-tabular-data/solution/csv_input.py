# region csv_input
import csv
from codecs import BOM_UTF8
from collections.abc import Iterator
from pathlib import Path

from models import COLUMNS, RawRow


def csv_rows(path: Path) -> Iterator[RawRow]:
    with path.open("rb") as source:
        has_bom = source.read(len(BOM_UTF8)) == BOM_UTF8
    encoding = "utf-8-sig" if has_bom else "gb18030"

    with path.open(encoding=encoding, errors="strict", newline="") as source:
        reader = csv.reader(source, strict=True)
        if tuple(next(reader, ())) != COLUMNS:
            raise ValueError(f"{path.name}：CSV 表头不符")

        while True:
            start = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                return
            yield RawRow(path.name, str(start), tuple(cells))


# endregion csv_input
