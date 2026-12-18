# region excel_cells
from collections.abc import Iterator
from pathlib import Path

from models import COLUMNS, RawRow
from openpyxl import load_workbook
from pypdf import PdfReader


def restore_excel_id(value: object, number_format: str | None) -> object:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return value
    if number_format != "00000" or not 0 <= value <= 99999:
        raise ValueError("编号位数无法确认")
    if value != int(value):
        raise ValueError("编号必须是五位数字")
    return f"{int(value):05d}"


# endregion excel_cells


# region excel
def excel_rows(path: Path) -> Iterator[RawRow]:
    book = load_workbook(path, read_only=True, data_only=False, keep_links=False)
    try:
        sheet = book["Orders"]
        sheet.reset_dimensions()
        rows = iter(sheet.iter_rows())
        if tuple(cell.value for cell in next(rows, ())) != COLUMNS:
            raise ValueError(f"{path.name}：Excel 表头不符")
        for line, cells in enumerate(rows, start=2):
            values = tuple(cell.value for cell in cells)
            values += (None,) * (len(COLUMNS) - len(values))
            if any(cell.data_type == "f" for cell in cells):
                yield RawRow(path.name, str(line), values, "包含公式")
                continue

            if any(cell.data_type == "e" for cell in cells):
                yield RawRow(path.name, str(line), values, "包含 Excel 错误值")
                continue

            try:
                number = restore_excel_id(values[0], cells[0].number_format if cells else None)
            except ValueError as error:
                yield RawRow(path.name, str(line), values, str(error))
                continue
            yield RawRow(path.name, str(line), (number, *values[1:]))
    finally:
        book.close()


# endregion excel


# region pdf
def pdf_rows(path: Path) -> Iterator[RawRow]:
    with path.open("rb") as source:
        reader = PdfReader(source)
        for page_no, page in enumerate(reader.pages, start=1):
            lines = page.extract_text().splitlines()
            if not lines or tuple(lines[0].split("|")) != COLUMNS:
                raise ValueError(f"{path.name} 第 {page_no} 页：PDF 文字模板不符")
            for line, text in enumerate(lines[1:], start=2):
                if text.strip():
                    yield RawRow(path.name, f"{page_no}:{line}", tuple(text.split("|")))


# endregion pdf
