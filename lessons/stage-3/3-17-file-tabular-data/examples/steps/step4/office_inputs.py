# region workbook
import zlib
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path
from typing import Any
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

from models import COLUMNS, DEFAULT_LIMITS, Limits, RawRow
from normalizers import check_header
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
from pypdf import PdfReader
from pypdf.errors import PyPdfError


def check_workbook(path: Path, limits: Limits) -> None:
    """分块解压每个成员，数实际读出的字节，不保留内容。"""
    unpacked = 0
    try:
        with ZipFile(path) as archive:
            for member in archive.infolist():
                with archive.open(member) as source:
                    while chunk := source.read(64 * 1024):
                        unpacked += len(chunk)
                        if unpacked > limits.unpacked_bytes:
                            raise ValueError(
                                f"{path.name}：解压后超过上限 {limits.unpacked_bytes} 字节"
                            )
    except (BadZipFile, EOFError, RuntimeError, zlib.error) as error:
        raise ValueError(
            f"{path.name}：不是有效的 xlsx，可能是改了扩展名或文件已损坏，请用 Excel 另存为 .xlsx"
        ) from error


# endregion workbook


# region excel_cells
def restore_excel_id(value: object, number_format: str) -> object:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return value
    if abs(value) >= 10**15:
        raise ValueError("编号超过 15 位又存成了数字，后几位已经丢失，请改成文本列重新导出")
    if number_format != "00000" or not 0 <= value <= 99999:
        raise ValueError("编号存成了数字，位数无法确认，请改成文本列重新导出")
    if value != int(value):
        raise ValueError("编号必须是五位数字")
    return f"{int(value):05d}"


# endregion excel_cells


# region excel_row
def excel_row(file: str, line: str, cells: tuple[Any, ...]) -> RawRow | None:
    """一行转成一条记录，整行空白时返回 None。"""
    # 数组公式读出来是对象，公式原文在它的 text 里。
    values = [getattr(cell.value, "text", cell.value) for cell in cells]
    if all(value is None or not str(value).strip() for value in values):
        return None
    while len(values) > len(COLUMNS) and values[-1] is None:
        values.pop()
    values += [None] * (len(COLUMNS) - len(values))
    raw = tuple(values)

    for index, cell in enumerate(cells):
        name = COLUMNS[index] if index < len(COLUMNS) else f"{get_column_letter(index + 1)} 列"
        if cell.data_type == "f":
            return RawRow(file, line, raw, "包含公式，请粘贴为数值后重新导出", name)
        if cell.data_type == "e":
            return RawRow(file, line, raw, "包含 Excel 错误值", name)
    try:
        number = restore_excel_id(raw[0], cells[0].number_format)
    except ValueError as error:
        return RawRow(file, line, raw, str(error), COLUMNS[0])
    return RawRow(file, line, (number, *raw[1:]))


# endregion excel_row


# region sheet_rows
def sheet_cells(file: str, sheet: Any) -> Iterator[tuple[Any, ...]]:
    """openpyxl 读到坏内容时抛出的 ValueError 没有文件名，在这里补上。"""
    try:
        yield from sheet.iter_rows()
    except ValueError as error:
        raise ValueError(f"{file}：工作表内容已损坏，请用 Excel 打开后另存为 .xlsx") from error


def sheet_rows(file: str, sheet: Any, limits: Limits) -> Iterator[tuple[int, tuple[Any, ...]]]:
    """逐行给出行号和单元格，遇到超出上限的行立刻停。"""
    sheet.reset_dimensions()
    for line, cells in enumerate(sheet_cells(file, sheet), start=1):
        if line > limits.rows + 1:
            raise ValueError(f"{file}：数据超过 {limits.rows} 行，请拆成几份")
        if len(cells) > limits.columns:
            raise ValueError(
                f"{file}：第 {line} 行有 {len(cells)} 列，超过上限 {limits.columns} 列，"
                "请删除右侧多余的列"
            )
        yield line, cells


# endregion sheet_rows


# region excel
def excel_rows(path: Path, limits: Limits = DEFAULT_LIMITS) -> Iterator[RawRow]:
    check_workbook(path, limits)
    try:
        with closing(
            load_workbook(path, read_only=True, data_only=False, keep_links=False)
        ) as book:
            if "Orders" not in book.sheetnames:
                names = "、".join(book.sheetnames)
                raise ValueError(f"{path.name}：没有名为 Orders 的工作表，只有 {names}")
            rows = sheet_rows(path.name, book["Orders"], limits)
            _, header = next(rows, (1, ()))
            check_header(path.name, (cell.value for cell in header))
            for line, cells in rows:
                row = excel_row(path.name, str(line), cells)
                if row is not None:
                    yield row
    except (IndexError, KeyError, TypeError, ParseError) as error:
        # 部件缺失或内容损坏时，openpyxl 抛出哪一种要看坏在哪里。
        raise ValueError(
            f"{path.name}：工作簿内容缺失或已损坏，请用 Excel 打开后另存为 .xlsx"
        ) from error


# endregion excel


# region pdf
def pdf_rows(path: Path) -> Iterator[RawRow]:
    try:
        with path.open("rb") as source:
            for page_no, page in enumerate(PdfReader(source).pages, start=1):
                lines = page.extract_text().splitlines()
                if not lines:
                    raise ValueError(f"{path.name}：第 {page_no} 页没有文字层，可能是扫描件")
                check_header(f"{path.name} 第 {page_no} 页", lines[0].split("|"))
                for line, text in enumerate(lines[1:], start=2):
                    if text.strip():
                        yield RawRow(path.name, f"{page_no}:{line}", tuple(text.split("|")))
    except PyPdfError as error:
        raise ValueError(f"{path.name}：不是有效的 PDF，或者文件已损坏") from error


# endregion pdf
