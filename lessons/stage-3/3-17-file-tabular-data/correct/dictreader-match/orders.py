"""拒收和接收都写成函数，清洗用 match，逐字段返回结果而不抛异常。"""

import csv
import itertools
import unicodedata

from csv_input import csv_rows
from models import AUDIT_COLUMNS, COLUMNS, DEFAULT_LIMITS
from normalizers import halfwidth, parse_amount, parse_day
from office_inputs import excel_rows, pdf_rows


def order_id(value):
    text = halfwidth(value) if type(value) is str else ""
    if len(text) == 5 and text.isascii() and text.isdigit():
        return text
    raise ValueError("要五位数字")


def note(value):
    if value is None or isinstance(value, str):
        return value or ""
    raise ValueError("不是文字")


RULES = {
    "order_id": order_id,
    "day": lambda v: str(parse_day(v)),
    "amount": lambda v: f"{parse_amount(v):.2f}",
    "note": note,
}


def guard(text, own=False):
    plain = unicodedata.normalize("NFKC", text)
    risky = plain.lstrip()[:1] in tuple("=+-@") or plain[:1] in tuple("\t\r\n")
    return "文本：" + text if risky or (own and text.startswith("文本：")) else text


def inspect(row, seen):
    """返回 (干净的一行, 列名, 原值, 原因)。"""
    if row.problem:
        return (
            None,
            row.column,
            dict(zip(COLUMNS, row.values, strict=False)).get(row.column),
            row.problem,
        )
    if len(row.values) != 4:
        return None, "", "", f"列数是 {len(row.values)}"
    clean = []
    for (name, rule), value in zip(RULES.items(), row.values, strict=False):
        try:
            clean.append(rule(value))
        except ValueError as error:
            return None, name, value, str(error)
    if clean[0] in seen:
        return None, "order_id", clean[0], "编号重复"
    return clean, "", "", ""


def rows_of(path, encoding, limits):
    if path.stat().st_size > limits.file_bytes:
        raise ValueError(f"{path.name} 太大")
    match path.suffix.lower():
        case ".csv":
            rows = csv_rows(path, encoding)
        case ".xlsx":
            rows = excel_rows(path, limits)
        case ".pdf":
            rows = pdf_rows(path)
        case other:
            raise ValueError(f"{path.name} 不认识 {other}")
    yield from itertools.islice(rows, limits.rows)
    if next(rows, None) is not None:
        raise ValueError(f"{path.name} 超过 {limits.rows} 行")


def clean_orders(sources, accepted, rejected, *, encodings=None, limits=DEFAULT_LIMITS):
    out = {True: csv.writer(accepted), False: csv.writer(rejected)}
    out[True].writerow(COLUMNS)
    out[False].writerow(AUDIT_COLUMNS)
    tally = {True: 0, False: 0}
    seen = set()
    for path in sources:
        for row in rows_of(path, dict(encodings or {}).get(path.name), limits):
            clean, column, value, reason = inspect(row, seen)
            if clean:
                seen.add(clean[0])
                out[True].writerow([*clean[:3], guard(clean[3])])
            else:
                shown = guard("" if value is None else str(value)[:50])
                source = guard(row.file, own=True)
                out[False].writerow([source, row.line, column, shown, reason])
            tally[clean is not None] += 1
    return tally[True], tally[False]
