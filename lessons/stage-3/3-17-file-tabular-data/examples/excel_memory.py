"""比较几种读法的内存峰值。临时文件约几 MB，结束时自动删除。"""

import tracemalloc
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook, load_workbook

ROWS = 20_000
NOTES = [f"第 {line} 单 " + "备注文字" * 25 for line in range(ROWS)]
MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
SHARED = (
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/'
    'vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml" /></Types>'
)


def make_inline(path: Path) -> None:
    """openpyxl 的存法：文字直接写在格子里。"""
    book = Workbook(write_only=True)
    sheet = book.create_sheet("Orders")
    for line, note in enumerate(NOTES):
        sheet.append((line, note))
    book.save(path)


def make_shared(path: Path, inline: Path, notes: list[str]) -> None:
    """Excel 的存法：格子里只放序号，文字放进共享字符串表，相同的文字只存一份。"""
    rows = "".join(
        f'<row r="{line}"><c r="A{line}"><v>{line}</v></c>'
        f'<c r="B{line}" t="s"><v>{line % len(notes)}</v></c></row>'
        for line in range(1, ROWS + 1)
    )
    table = "".join(f"<si><t>{note}</t></si>" for note in notes)
    with ZipFile(inline) as source, ZipFile(path, "w", ZIP_DEFLATED) as target:
        for name in source.namelist():
            text = source.read(name).decode()
            if name == "xl/worksheets/sheet1.xml":
                text = f'<worksheet xmlns="{MAIN}"><sheetData>{rows}</sheetData></worksheet>'
            target.writestr(name, text.replace("</Types>", SHARED))
        target.writestr("xl/sharedStrings.xml", f'<sst xmlns="{MAIN}">{table}</sst>')


# region measure
def peak(path: Path, *, read_only: bool) -> str:
    tracemalloc.start()
    book = load_workbook(path, read_only=read_only)
    rows = sum(1 for _ in book.worksheets[0].iter_rows(values_only=True))
    book.close()
    _, highest = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    return f"{rows} 行，峰值 {highest / 1024 / 1024:.1f} MB"


# endregion measure


def show(title: str, call: Callable[[], str]) -> None:
    print(f"{title}：{call()}")


def main() -> None:
    with TemporaryDirectory() as folder:
        inline, distinct, repeated = (
            Path(folder, name) for name in ("inline.xlsx", "distinct.xlsx", "repeated.xlsx")
        )
        make_inline(inline)
        make_shared(distinct, inline, NOTES)
        make_shared(repeated, inline, NOTES[:10])
        # region compare
        show("普通模式，文字在格子里", lambda: peak(inline, read_only=False))
        show("只读模式，文字在格子里", lambda: peak(inline, read_only=True))
        show("只读模式，共享表里 2 万段文字", lambda: peak(distinct, read_only=True))
        show("只读模式，共享表里 10 段文字", lambda: peak(repeated, read_only=True))
        # endregion compare


if __name__ == "__main__":
    main()
