"""csv.DictReader 流式读，编码靠试解码整个字节流的生成器判断。"""

import codecs
import csv
from functools import partial

from models import COLUMNS, RawRow
from normalizers import check_header


def guess(path):
    with path.open("rb") as raw:
        blocks = iter(partial(raw.read, 1 << 15), b"")
        first = next(blocks, b"")
        if first.startswith(b"\xef\xbb\xbf"):
            return "utf-8-sig"
        ascii_only = first.isascii()

        def rest():
            nonlocal ascii_only
            yield first
            for block in blocks:
                ascii_only = ascii_only and block.isascii()
                yield block

        try:
            for _ in codecs.iterdecode(rest(), "utf-8"):
                pass
        except UnicodeDecodeError:
            return "gb18030"
    if not ascii_only:
        raise ValueError(f"{path.name} 像是 UTF-8 却没有 BOM，先确认编码")
    return "ascii"


def suspicious(value):
    """GB18030 读出来的一格，其实是 UTF-8 的中文。"""
    raw = value.encode("gb18030")
    text, _ = codecs.utf_8_decode(raw, "replace", False)
    return "\ufffd" not in text and sum(len(char.encode()) == 3 for char in text) > 1


def make_row(file, line, values, sure):
    while len(values) > 4 and not values[-1].strip():
        values = values[:-1]
    bad = [
        name for name, value in zip(COLUMNS, values, strict=False) if not sure and suspicious(value)
    ]
    if bad:
        return RawRow(file, line, tuple(values), "编码和文件其余部分不一致", bad[0])
    return RawRow(file, line, tuple(values))


def csv_rows(path, encoding=None):
    chosen = encoding or guess(path)
    try:
        codecs.lookup(chosen)
    except LookupError:
        raise ValueError(f"{path.name} 指定的编码 {chosen} 写错了") from None
    if chosen.lower().replace("_", "-") in ("utf-8", "utf8"):
        chosen = "utf-8-sig"
    with path.open(encoding=chosen, newline="") as text:
        table = csv.DictReader(text, restkey="more", restval=None, strict=True)
        try:
            check_header(path.name, table.fieldnames or [])
            table.fieldnames = list(COLUMNS)
            while True:
                try:
                    record = next(table)
                except StopIteration:
                    break
                values = [record[name] for name in COLUMNS if record[name] is not None]
                values += record.get("more", [])
                # DictReader 会自己跳过空行，起始行要从记录占的行数倒推。
                height = 1 + sum(value.count("\n") for value in values)
                line, _done = table.line_num - height + 1, table.line_num
                if not any(value.strip() for value in values):
                    continue
                yield make_row(path.name, str(line), values, encoding is not None)
        except UnicodeDecodeError as error:
            raise ValueError(f"{path.name} 有字节不是 {chosen}") from error
