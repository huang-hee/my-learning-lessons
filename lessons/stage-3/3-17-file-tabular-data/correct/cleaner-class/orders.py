"""写成一个有状态的类，每条记录返回接收或拒收的结果，再由类写出去。"""

import csv
import unicodedata
from collections.abc import Iterable, Mapping
from dataclasses import astuple, dataclass, field
from pathlib import Path
from typing import TextIO

from csv_input import csv_rows
from models import AUDIT_COLUMNS, COLUMNS, DEFAULT_LIMITS, Limits, RawRow
from normalizers import halfwidth, parse_amount, parse_day
from office_inputs import excel_rows, pdf_rows


@dataclass
class Accepted:
    order_id: str
    day: str
    amount: str
    note: str


@dataclass
class Refused:
    file: str
    line: str
    column: str
    value: str
    reason: str


def escape(text: str) -> str:
    plain = unicodedata.normalize("NFKC", text)
    risky = plain.strip()[:1] in {"=", "+", "-", "@"} or plain[:1] in {"\t", "\r", "\n"}
    return f"文本：{text}" if risky else text


@dataclass
class Cleaner:
    limits: Limits
    seen: set[str] = field(default_factory=set)
    refused: int = 0

    def refuse(self, row: RawRow, column: str, value: object, reason: str) -> Refused:
        self.refused += 1
        file = f"文本：{row.file}" if row.file.startswith("文本：") else escape(row.file)
        shown = "" if value is None else str(value)[:80]
        return Refused(file, row.line, column, escape(shown), reason)

    def clean(self, row: RawRow) -> Accepted | Refused:
        by_name = dict(zip(COLUMNS, row.values, strict=False))
        if row.problem:
            return self.refuse(row, row.column, by_name.get(row.column), row.problem)
        if len(row.values) != len(COLUMNS):
            return self.refuse(row, "", "", "列数和表头对不上")
        order, day, amount, note = row.values
        text = halfwidth(order) if isinstance(order, str) else ""
        if len(text) != 5 or not (text.isascii() and text.isdigit()):
            return self.refuse(row, "order_id", order, "编号要五位数字")
        try:
            clean_day = parse_day(day).isoformat()
        except ValueError as error:
            return self.refuse(row, "day", day, str(error))
        try:
            clean_amount = str(parse_amount(amount).quantize(parse_amount("0.01")))
        except ValueError as error:
            return self.refuse(row, "amount", amount, str(error))
        if note is not None and not isinstance(note, str):
            return self.refuse(row, "note", note, "备注不是文字")
        if text in self.seen:
            return self.refuse(row, "order_id", order, "编号重复")
        self.seen.add(text)
        return Accepted(text, clean_day, clean_amount, escape(note or ""))

    def rows(self, path: Path, encoding: str | None) -> Iterable[RawRow]:
        if path.stat().st_size > self.limits.file_bytes:
            raise ValueError(f"文件太大：{path.name}")
        suffix = path.suffix.lower()
        if suffix == ".csv":
            source = csv_rows(path, encoding)
        elif suffix == ".xlsx":
            source = excel_rows(path, self.limits)
        elif suffix == ".pdf":
            source = pdf_rows(path)
        else:
            raise ValueError(f"不支持的格式：{path.name}")
        for number, row in enumerate(source):
            if number >= self.limits.rows:
                raise ValueError(f"行数太多：{path.name}")
            yield row


def clean_orders(
    sources: Iterable[Path],
    accepted: TextIO,
    rejected: TextIO,
    *,
    encodings: Mapping[str, str] | None = None,
    limits: Limits = DEFAULT_LIMITS,
) -> tuple[int, int]:
    good, bad = csv.writer(accepted), csv.writer(rejected)
    good.writerow(COLUMNS)
    bad.writerow(AUDIT_COLUMNS)
    cleaner = Cleaner(limits)
    for path in sources:
        for row in cleaner.rows(path, encodings.get(path.name) if encodings else None):
            result = cleaner.clean(row)
            (good if isinstance(result, Accepted) else bad).writerow(astuple(result))
    return len(cleaner.seen), cleaner.refused
