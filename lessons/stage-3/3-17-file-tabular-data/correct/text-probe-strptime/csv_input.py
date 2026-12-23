"""用文本流逐行试读判断编码，读记录写成一个迭代器类。"""

import csv
from collections.abc import Iterator
from pathlib import Path

from models import COLUMNS, RawRow
from normalizers import check_header


def looks_utf8(path: Path) -> bool:
    ascii_only = True
    try:
        with path.open(encoding="utf-8", newline="") as text:
            for line in text:
                ascii_only &= line.isascii()
    except UnicodeDecodeError:
        return False
    return not ascii_only


def choose(path: Path) -> str:
    with path.open("rb") as raw:
        if raw.read(3) == b"\xef\xbb\xbf":
            return "utf-8-sig"
    if looks_utf8(path):
        raise ValueError(f"{path.name} 看起来是 UTF-8，但没有标记。请写明 encoding")
    return "gb18030"


def garbled(cell: str) -> bool:
    """去掉末尾 0 到 2 个字节再按 UTF-8 解，能解出两个以上汉字就算混进来的 UTF-8。"""
    data = cell.encode("gb18030")
    for end in range(len(data), len(data) - 3, -1):
        try:
            text = data[: max(end, 0)].decode("utf-8")
        except UnicodeDecodeError:
            continue
        return len([char for char in text if ord(char) > 0x7FF]) > 1
    return False


class Rows:
    def __init__(self, path: Path, encoding: str, sure: bool) -> None:
        self.path = path
        self.sure = sure
        try:
            self.stream = path.open(encoding=encoding, newline="")
        except LookupError as error:
            raise ValueError(f"{path.name} 指定的编码 {encoding} 不存在") from error
        self.reader = csv.reader(self.stream, strict=True)

    def __iter__(self) -> Iterator[RawRow]:
        try:
            with self.stream:
                check_header(self.path.name, next(self.reader, []))
                before = self.reader.line_num
                for cells in self.reader:
                    line, before = before + 1, self.reader.line_num
                    if "".join(cells).strip():
                        yield self.row(f"{line}", cells)
        except (UnicodeDecodeError, csv.Error) as error:
            raise ValueError(f"{self.path.name} 读不下去：{error}") from error

    def row(self, line: str, cells: list[str]) -> RawRow:
        extra = cells[len(COLUMNS) :]
        values = tuple(cells if any(map(str.strip, extra)) else cells[: len(COLUMNS)])
        if not self.sure:
            for name, value in zip(COLUMNS, values, strict=False):
                if garbled(value):
                    return RawRow(self.path.name, line, values, "疑似混入 UTF-8 编码", name)
        return RawRow(self.path.name, line, values)


def csv_rows(path: Path, encoding: str | None = None) -> Iterator[RawRow]:
    return iter(Rows(path, encoding or choose(path), sure=encoding is not None))
