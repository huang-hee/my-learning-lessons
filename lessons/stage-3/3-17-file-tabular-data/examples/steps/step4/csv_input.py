# region encoding
import codecs
import csv
from collections.abc import Iterator
from pathlib import Path

from models import COLUMNS, RawRow
from normalizers import check_header


def detect_encoding(path: Path) -> str:
    """有 BOM 就按 BOM。没有时按约定是 GB18030，除非内容明显是另一种编码。"""
    decoder = codecs.getincrementaldecoder("utf-8")()
    only_ascii = True
    with path.open("rb") as source:
        head = source.read(3)
        if head == codecs.BOM_UTF8:
            return "utf-8-sig"
        if head.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
            raise ValueError(f"{path.name}：这是 UTF-16 编码，请另存为「CSV UTF-8」再提交")
        source.seek(0)
        try:
            while chunk := source.read(64 * 1024):
                only_ascii = only_ascii and chunk.isascii()
                decoder.decode(chunk)
            decoder.decode(b"", final=True)
        except UnicodeDecodeError:
            return "gb18030"
    if only_ascii:
        return "gb18030"
    raise ValueError(
        f"{path.name}：没有 BOM，内容却符合 UTF-8，和约定的 GB18030 对不上。"
        "请向提供方确认，再明确指定编码"
    )


# endregion encoding


# region csv_row
def looks_like_utf8(text: str) -> bool:
    """按 GB18030 读出的文字，原来的字节是不是一段 UTF-8 中文，末尾缺了字节也算。"""
    if text.isascii():
        return False
    data = text.encode("gb18030")
    try:
        again = codecs.getincrementaldecoder("utf-8")().decode(data)
    except UnicodeDecodeError:
        return False
    # 汉字的 UTF-8 是三个字节。两个字节的巧合很多，例如「煤」，不算数。
    return sum(char >= "\u0800" for char in again) >= 2


def csv_row(file: str, line: str, cells: list[str], guessed: bool) -> RawRow:
    while len(cells) > len(COLUMNS) and not cells[-1].strip():
        cells.pop()
    for index, cell in enumerate(cells):
        if guessed and looks_like_utf8(cell):
            name = COLUMNS[index] if index < len(COLUMNS) else ""
            problem = "这一格像是 UTF-8 编码，和约定的 GB18030 不一致，请统一编码后重新导出"
            return RawRow(file, line, tuple(cells), problem, name)
    return RawRow(file, line, tuple(cells))


# endregion csv_row


# region csv_rows
def csv_rows(path: Path, encoding: str | None = None) -> Iterator[RawRow]:
    chosen = encoding or detect_encoding(path)
    try:
        if codecs.lookup(chosen).name == "utf-8":
            chosen = "utf-8-sig"
    except LookupError as error:
        raise ValueError(f"{path.name}：不认识编码 {chosen}，常用 utf-8 或 gb18030") from error

    start = 1
    with path.open(encoding=chosen, errors="strict", newline="") as source:
        reader = csv.reader(source, strict=True)
        try:
            check_header(path.name, next(reader, ()))
            while True:
                start = reader.line_num + 1
                cells = next(reader, None)
                if cells is None:
                    return
                if any(cell.strip() for cell in cells):
                    yield csv_row(path.name, str(start), cells, encoding is None)
        except UnicodeDecodeError as error:
            raise ValueError(
                f"{path.name}：第 {start} 行或之后有字节不符合 {chosen} 编码"
            ) from error
        except csv.Error as error:
            raise ValueError(f"{path.name}：从第 {start} 行起的记录读不完整，{error}") from error


# endregion csv_rows
