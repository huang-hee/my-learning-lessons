"""手写状态机，按字符逐个走。"""

import codecs

from models import COLUMNS, RawRow
from normalizers import check_header

BOM = b"\xef\xbb\xbf"


def pick(path):
    seen_high = False
    with path.open("rb") as raw:
        if raw.read(3) == BOM:
            return "utf-8-sig"
        raw.seek(0)
        for line in raw:
            try:
                line.decode("utf-8")
            except UnicodeDecodeError:
                return "gb18030"
            seen_high = seen_high or not line.isascii()
    if seen_high:
        raise ValueError(f"{path.name}：没有 BOM 的 UTF-8，请指定编码")
    return "gb18030"


def records(stream, name):
    cells, cell, state = [], [], "start"
    line = begin = 1
    for physical in stream:
        for char in physical:
            if state == "quoted":
                if char == '"':
                    state = "closing"
                else:
                    cell.append(char)
            elif state == "closing" and char == '"':
                cell.append(char)
                state = "quoted"
            elif char == ",":
                cells.append("".join(cell))
                cell, state = [], "start"
            elif char in "\r\n":
                pass
            elif char == '"' and state == "start":
                state = "quoted"
            elif state == "closing":
                raise ValueError(f"{name}：第 {line} 行引号后面还有字符")
            else:
                cell.append(char)
                state = "plain"
        line += 1
        if state != "quoted":
            cells.append("".join(cell))
            yield begin, tuple(cells)
            cells, cell, state, begin = [], [], "start", line
    if state == "quoted":
        raise ValueError(f"{name}：从第 {begin} 行开始的引号没有闭合")


def suspicious(value):
    """把这一格的字节交给增量解码器，看是不是 UTF-8 的中文。"""
    decoder = codecs.getincrementaldecoder("utf-8")()
    try:
        text = decoder.decode(value.encode("gb18030"))
    except UnicodeDecodeError:
        return False
    return sum(len(char.encode()) == 3 for char in text) > 1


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
    try:
        stream = path.open(encoding=encoding or pick(path), newline="")
    except LookupError as error:
        raise ValueError(f"{path.name}：没有 {encoding} 这种编码") from error
    with stream:
        table = records(stream, path.name)
        try:
            check_header(path.name, next(table, (0, ()))[1])
            for begin, cells in table:
                if any(map(str.strip, cells)):
                    yield make_row(path.name, str(begin), cells, encoding is not None)
        except UnicodeDecodeError as error:
            raise ValueError(f"{path.name}：编码不对") from error
