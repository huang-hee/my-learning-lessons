# region convert
import csv
import re
import unicodedata
from collections.abc import Callable, Iterable, Iterator, Mapping
from pathlib import Path
from typing import TextIO

from csv_input import csv_rows
from models import AUDIT_COLUMNS, COLUMNS, DEFAULT_LIMITS, Limits, RawRow
from normalizers import halfwidth, parse_amount, parse_day
from office_inputs import excel_rows, pdf_rows


class RowError(ValueError):
    """一条记录不能接收：哪一列、原来的值、原因。"""

    def __init__(self, reason: str, column: str = "", value: object = None) -> None:
        super().__init__(reason)
        self.column = column
        self.value = value


def parse_order(value: object) -> str:
    text = halfwidth(value) if isinstance(value, str) else ""
    if re.fullmatch(r"[0-9]{5}", text) is None:
        raise ValueError("编号必须是五位数字，例如 00042")
    return text


def parse_note(value: object) -> str:
    if value is not None and not isinstance(value, str):
        raise ValueError("备注必须是文本")
    return value or ""


# endregion convert


# region clean_row
def clean_row(row: RawRow) -> tuple[str, str, str, str]:
    values = dict(zip(COLUMNS, row.values, strict=False))
    if row.problem is not None:
        raise RowError(row.problem, row.column, values.get(row.column))
    if len(row.values) != len(COLUMNS):
        raise RowError(f"有 {len(row.values)} 列，应为 {len(COLUMNS)} 列")

    def read[T](column: str, parse: Callable[[object], T]) -> T:
        try:
            return parse(values[column])
        except ValueError as error:
            raise RowError(str(error), column, values[column]) from error

    return (
        read("order_id", parse_order),
        read("day", parse_day).isoformat(),
        format(read("amount", parse_amount), ".2f"),
        read("note", parse_note),
    )


# endregion clean_row


# region spreadsheet
TEXT_PREFIX = "文本："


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


def audit_value(value: object) -> str:
    """原值只留开头一段，够对照原件就行。"""
    text = "" if value is None else str(value)
    return spreadsheet_text(text if len(text) <= 50 else f"{text[:50]}…")


# endregion spreadsheet


# region open_rows
def open_rows(path: Path, encoding: str | None, limits: Limits) -> Iterator[RawRow]:
    size = path.stat().st_size
    if size > limits.file_bytes:
        raise ValueError(f"{path.name}：文件有 {size} 字节，超过上限 {limits.file_bytes} 字节")
    suffix = path.suffix.lower()
    if suffix == ".csv":
        return csv_rows(path, encoding)
    if suffix == ".xlsx":
        return excel_rows(path, limits)
    if suffix == ".pdf":
        return pdf_rows(path)
    raise ValueError(f"{path.name}：不支持 {suffix} 文件，请提供 .csv、.xlsx 或 .pdf")


# endregion open_rows


# region clean
def clean_orders(
    sources: Iterable[Path],
    accepted: TextIO,
    rejected: TextIO,
    *,
    encodings: Mapping[str, str] | None = None,
    limits: Limits = DEFAULT_LIMITS,
) -> tuple[int, int]:
    good = csv.writer(accepted)
    bad = csv.writer(rejected)
    good.writerow(COLUMNS)
    bad.writerow(AUDIT_COLUMNS)
    seen: set[str] = set()
    written = refused = 0
    for path in sources:
        encoding = (encodings or {}).get(path.name)
        for count, row in enumerate(open_rows(path, encoding, limits), start=1):
            if count > limits.rows:
                raise ValueError(f"{path.name}：数据超过 {limits.rows} 行，请拆成几份")
            try:
                order, day, amount, note = clean_row(row)
                if order in seen:
                    raise RowError("编号重复，前面已经接收过", COLUMNS[0], order)
            except RowError as error:
                column, value = error.column, audit_value(error.value)
                bad.writerow((audit_file(row.file), row.line, column, value, str(error)))
                refused += 1
                continue
            good.writerow((order, day, amount, spreadsheet_text(note)))
            seen.add(order)
            written += 1
    return written, refused


# endregion clean
