"""从上限往下减解压出来的字节，减到负数就停；Excel 用行号范围截断，PDF 逐页展开成一个列表。"""

import zipfile
from contextlib import closing
from functools import partial
from itertools import zip_longest

import openpyxl
import pypdf
from models import COLUMNS, DEFAULT_LIMITS, RawRow
from normalizers import check_header
from pypdf.errors import PyPdfError

NUMERIC = (int, float)


def count_down(archive, limit):
    """逐块解压，返回还剩多少额度。变成负数时马上停。"""
    for info in archive.infolist():
        with archive.open(info) as stream:
            for block in iter(partial(stream.read, 1 << 15), b""):
                limit -= len(block)
                if limit < 0:
                    return limit
    return limit


def refuse_large(path, limit):
    try:
        with zipfile.ZipFile(path) as archive:
            left = count_down(archive, limit)
            complete = "xl/workbook.xml" in archive.namelist()
    except (zipfile.BadZipFile, EOFError, RuntimeError) as error:
        raise ValueError(f"{path.name} 打不开，不是完整的 xlsx") from error
    if left < 0:
        raise ValueError(f"{path.name} 解压后太大，上限 {limit} 字节")
    if not complete:
        raise ValueError(f"{path.name} 是 ZIP 文件，但里面不是工作簿")


def inspect(cells):
    """返回这一行的问题：（列名，原因），没有问题时返回 None。"""
    reasons = {"f": "这一格是公式", "e": "这一格是错误值"}
    for name, cell in zip_longest(COLUMNS, cells):
        if cell is not None and cell.data_type in reasons:
            return name or "额外的列", reasons[cell.data_type]
    first = cells[0]
    if type(first.value) in NUMERIC:
        whole = 0 <= first.value <= 99999 and first.value % 1 == 0
        if first.number_format != "0" * 5 or not whole:
            return "order_id", "编号存成了数字，原来的位数不可靠"
    return None


def readable(name, rows):
    """逐行转交，读到坏内容时换成带文件名的说明。"""
    while True:
        try:
            cells = next(rows, None)
        except (ArithmeticError, LookupError, SyntaxError, ValueError) as error:
            raise ValueError(f"{name} 的工作表内容坏了，读不下去") from error
        if cells is None:
            return
        yield cells


def excel_rows(path, limits=DEFAULT_LIMITS):
    refuse_large(path, limits.unpacked_bytes)
    with closing(openpyxl.load_workbook(path, read_only=True)) as book:
        if "Orders" not in book.sheetnames:
            raise ValueError(f"{path.name} 缺少工作表 Orders")
        sheet = book["Orders"]
        sheet.reset_dimensions()
        last = limits.rows + 1
        source = readable(path.name, sheet.iter_rows(max_row=last + 1))
        for line, cells in enumerate(source, start=1):
            if len(cells) > limits.columns:
                raise ValueError(f"{path.name} 第 {line} 行太宽，最多 {limits.columns} 列")
            if line == 1:
                check_header(path.name, [cell.value for cell in cells])
                continue
            if line > last:
                raise ValueError(f"{path.name} 超过 {limits.rows} 行")
            values = tuple(cell.value for cell in cells)
            if not any(value not in (None, "") for value in values):
                continue
            values += (None,) * (4 - len(values))
            if problem := inspect(cells):
                yield RawRow(path.name, str(line), values, problem[1], problem[0])
            elif type(values[0]) in NUMERIC:
                yield RawRow(path.name, str(line), (str(int(values[0])).zfill(5), *values[1:]))
            else:
                yield RawRow(path.name, str(line), values)


def pdf_rows(path):
    records = []
    try:
        pages = list(pypdf.PdfReader(path).pages)
    except PyPdfError as error:
        raise ValueError(f"{path.name} 不是完整的 PDF") from error
    for number, page in enumerate(pages, start=1):
        header, *lines = page.extract_text().split("\n")
        check_header(path.name, header.strip().split("|"))
        records += [
            RawRow(path.name, f"{number}:{index}", tuple(line.split("|")))
            for index, line in enumerate(lines, start=2)
            if line and not line.isspace()
        ]
    return iter(records)
