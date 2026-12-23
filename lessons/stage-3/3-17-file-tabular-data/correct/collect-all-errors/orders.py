"""一条记录里的错误全部收集，写进同一行原因；列名和原值取第一处。"""

import csv
import re
from itertools import islice

from csv_input import csv_rows
from models import AUDIT_COLUMNS, COLUMNS, DEFAULT_LIMITS
from normalizers import halfwidth, parse_amount, parse_day
from office_inputs import excel_rows, pdf_rows


def order_id(value):
    if not re.fullmatch("[0-9]{5}", halfwidth(str(value or ""))):
        raise ValueError("编号不是五位数字")
    return halfwidth(value)


def note(value):
    if value is None:
        return ""
    if type(value) is not str:
        raise ValueError("备注不是文字")
    return value


RULES = {
    "order_id": order_id,
    "day": lambda value: str(parse_day(value)),
    "amount": lambda value: f"{parse_amount(value):.2f}",
    "note": note,
}


def check(row, seen):
    """返回（清洗后的记录，问题列表）。每个问题是（列名，原值，原因）。"""
    if row.problem:
        index = COLUMNS.index(row.column) if row.column in COLUMNS else None
        return {}, [(row.column, "" if index is None else row.values[index], row.problem)]
    if len(row.values) != 4:
        return {}, [("", "", f"应有 4 列，实际 {len(row.values)} 列")]
    clean, problems = {}, []
    for name, value in zip(COLUMNS, row.values, strict=True):
        try:
            clean[name] = RULES[name](value)
        except ValueError as error:
            problems.append((name, value, f"{name}：{error}"))
    if not problems and clean["order_id"] in seen:
        problems.append(("order_id", clean["order_id"], "编号重复"))
    return clean, problems


def safe(value):
    text = str(value if value is not None else "")
    first = halfwidth(text)[:1]
    if text.startswith("文本：") or text[:1] in ("\t", "\r", "\n") or first in tuple("=+-@"):
        return "文本：" + text
    return text


def safe_note(text):
    return text if text.startswith("文本：") else safe(text)


def rows_of(path, encoding, limits):
    if path.stat().st_size > limits.file_bytes:
        raise ValueError(f"{path.name} 太大，上限 {limits.file_bytes} 字节")
    readers = {
        ".csv": lambda: csv_rows(path, encoding),
        ".xlsx": lambda: excel_rows(path, limits),
        ".pdf": lambda: pdf_rows(path),
    }
    if path.suffix.lower() not in readers:
        raise ValueError(f"{path.name} 的格式不支持")
    rows = readers[path.suffix.lower()]()
    yield from islice(rows, limits.rows)
    if next(rows, None) is not None:
        raise ValueError(f"{path.name} 的行数超过 {limits.rows}")


def clean_orders(sources, accepted, rejected, *, encodings=None, limits=DEFAULT_LIMITS):
    good, bad = csv.writer(accepted), csv.writer(rejected)
    good.writerow(COLUMNS)
    bad.writerow(AUDIT_COLUMNS)
    seen, refused = set(), 0
    for path in sources:
        for row in rows_of(path, (encodings or {}).get(path.name), limits):
            clean, problems = check(row, seen)
            if problems:
                column, value, _ = problems[0]
                reason = "；".join(text for _, _, text in problems)
                bad.writerow(
                    [safe(row.file), row.line, column, safe_note(str(value or "")), reason]
                )
                refused += 1
            else:
                seen.add(clean["order_id"])
                good.writerow([*list(clean.values())[:3], safe_note(clean["note"])])
    return len(seen), refused
