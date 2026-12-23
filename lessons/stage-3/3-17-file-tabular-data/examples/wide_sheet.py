"""造一份每行都有一格在最后一列的工作簿，比较逐格处理和遇到超宽就停。"""

import re
from io import BytesIO
from time import perf_counter
from zipfile import ZIP_DEFLATED, ZipFile

from openpyxl import Workbook, load_workbook

ROWS = 2000
SHEET = "xl/worksheets/sheet1.xml"


def make_wide() -> bytes:
    book = Workbook(write_only=True)
    sheet = book.create_sheet("Orders")
    for line in range(ROWS):
        sheet.append((line,))
    plain, wide = BytesIO(), BytesIO()
    book.save(plain)
    with ZipFile(plain) as source, ZipFile(wide, "w", ZIP_DEFLATED) as target:
        for name in source.namelist():
            text = source.read(name)
            if name == SHEET:
                text = re.sub(rb"</row>", b'<c t="n"><v>1</v></c></row>', text)
                text = re.sub(
                    rb'<c r="A(\d+)"(.*?)</c><c ', rb'<c r="A\1"\2</c><c r="XFD\1" ', text
                )
            target.writestr(name, text)
    return wide.getvalue()


data = make_wide()
with ZipFile(BytesIO(data)) as archive:
    print(len(data), "字节，解压后", sum(member.file_size for member in archive.infolist()), "字节")


# region compare
def read(columns: int | None) -> str:
    sheet = load_workbook(BytesIO(data), read_only=True).worksheets[0]
    sheet.reset_dimensions()
    total = filled = 0
    for line, cells in enumerate(sheet.iter_rows(), start=1):
        if columns is not None and len(cells) > columns:
            return f"第 {line} 行有 {len(cells)} 列，停下，处理了 {total} 格"
        for cell in cells:
            if cell.data_type != "f" and cell.value is not None:
                filled += 1
        total += len(cells)
    return f"处理了 {line} 行、{total} 格，有内容的只有 {filled} 格"


for columns in (None, 100):
    start = perf_counter()
    result = read(columns)
    print(f"列数上限 {columns}：{result}，{perf_counter() - start:.2f} 秒")
# endregion compare
