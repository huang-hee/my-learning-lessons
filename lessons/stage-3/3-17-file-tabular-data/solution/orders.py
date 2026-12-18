# region convert
import csv
import re
import unicodedata
from collections.abc import Iterable
from pathlib import Path
from typing import TextIO

from csv_input import csv_rows
from models import AUDIT_COLUMNS, COLUMNS, RawRow
from normalizers import parse_amount, parse_day
from office_inputs import excel_rows, pdf_rows

TEXT_PREFIX = "文本："
READERS = {".csv": csv_rows, ".xlsx": excel_rows, ".pdf": pdf_rows}


def clean_row(row: RawRow) -> tuple[str, str, str, str]:
    if row.problem is not None:
        raise ValueError(row.problem)
    if len(row.values) != 4:
        raise ValueError("列数不符")
    order, day, amount, note = row.values
    if not isinstance(order, str) or re.fullmatch(r"[0-9]{5}", order.strip()) is None:
        raise ValueError("编号必须是五位数字")
    if note is not None and not isinstance(note, str):
        raise ValueError("备注必须是文本")
    return (
        order.strip(),
        parse_day(day).isoformat(),
        format(parse_amount(amount), ".2f"),
        note or "",
    )


# endregion convert


# region spreadsheet
def spreadsheet_text(value: str) -> str:
    text = unicodedata.normalize("NFKC", value)
    leading = text.lstrip()
    if leading.startswith(("=", "+", "-", "@")) or text.startswith(("\t", "\r", "\n")):
        return f"{TEXT_PREFIX}{value}"
    return value


def audit_file(value: str) -> str:
    if value.startswith(TEXT_PREFIX):
        return f"{TEXT_PREFIX}{value}"
    return spreadsheet_text(value)


# endregion spreadsheet


# region clean
def clean_orders(sources: Iterable[Path], accepted: TextIO, rejected: TextIO) -> tuple[int, int]:
    good = csv.writer(accepted)
    bad = csv.writer(rejected)
    good.writerow(COLUMNS)
    bad.writerow(AUDIT_COLUMNS)
    seen: set[str] = set()
    written = refused = 0
    for path in sources:
        reader = READERS.get(path.suffix.lower())
        if reader is None:
            raise ValueError(f"{path.name}：不支持的文件格式")
        for row in reader(path):
            try:
                order, day, amount, note = clean_row(row)
                if order in seen:
                    raise ValueError("编号重复")
            except ValueError as error:
                bad.writerow((audit_file(row.file), row.line, str(error)))
                refused += 1
                continue
            good.writerow((order, day, amount, spreadsheet_text(note)))
            seen.add(order)
            written += 1
    return written, refused


# endregion clean
