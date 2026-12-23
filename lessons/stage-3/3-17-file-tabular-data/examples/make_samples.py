"""生成本课使用的合成订单文件。"""

import csv
from argparse import ArgumentParser
from codecs import BOM_UTF8
from datetime import date
from pathlib import Path

from openpyxl import Workbook
from reportlab.pdfgen.canvas import Canvas

COLUMNS = ("order_id", "day", "amount", "note")


def make_csv(folder: Path) -> None:
    with (folder / "legacy.csv").open("w", encoding="gb18030", newline="") as stream:
        rows = csv.writer(stream)
        rows.writerow(COLUMNS)
        rows.writerows(
            [
                ("00001", "2025-02-28", "￥１，２３４．５０", "一箱,分开装\r\n次日送"),
                ("00002", "03/04/2025", "18.00", "等确认日期"),
                ("00003", "13/04/2025", "0.10", "  ＝1+1"),
                ("00004", "2025-04-13", "1,23", "错误分组"),
            ]
        )

    utf8_example = "order_id,day,amount,note\r\n00008,2025-04-13,0.30,加急\r\n"
    (folder / "with-bom.csv").write_bytes(BOM_UTF8 + utf8_example.encode("utf-8"))


def make_messy_csv(folder: Path) -> None:
    header = ",".join(COLUMNS) + "\r\n"
    no_bom = f"{header}00031,2025-04-18,20,北京仓库发货\r\n00032,2025-04-18,21,快件\r\n"
    (folder / "no-bom.csv").write_bytes(no_bom.encode("utf-8"))
    (folder / "coal.csv").write_bytes(f"{header}00033,2025-04-18,22,煤\r\n".encode("gb18030"))

    lines = (
        " order_id ,day,ａｍｏｕｎｔ,note",
        "０００２１,2025年4月18日,￥１２.５０,全角编号和中文日期",
        "",
        "00022,2025/4/18,1,234.50,千分位没有加引号",
        "00023,2025-04-18,12①,金额后面贴着脚注",
        "00024,20250418,9,八位数字的日期",
        ",,,",
        "2.02504E+17,2025-04-18,9,编号成了科学计数法",
        "",
    )
    (folder / "messy.csv").write_bytes("\r\n".join(lines).encode("gb18030"))


def make_excel(path: Path) -> None:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.title = "Orders"
    sheet.append(COLUMNS)
    sheet.append((5, date(2025, 4, 13), 12.5, "数字编号有格式"))
    sheet["A2"].number_format = "00000"
    sheet.append((6, date(2025, 4, 14), 6, "数字编号没有格式"))
    sheet.append(("00007", date(2025, 4, 15), "=3+4", "公式"))
    sheet.append(("00009", date(2025, 4, 16), 9, "合并区域左上格"))
    sheet.append((None, date(2025, 4, 17), 10, "合并区域下方格"))
    sheet.merge_cells("A5:A6")
    workbook.save(path)
    workbook.close()


def make_pdf(path: Path) -> None:
    document = Canvas(str(path), invariant=True)
    for lines in (
        ("00001|2025-02-28|1234.50|duplicate", "00010|04/16/2025|9.25|store pickup"),
        ("00011|2025-02-30|2|invalid day", "00012|2025-04-17|-6|refund"),
    ):
        document.drawString(60, 780, "|".join(COLUMNS))
        for index, line in enumerate(lines, start=1):
            document.drawString(60, 780 - 20 * index, line)
        document.showPage()
    document.save()


def make_samples(folder: Path) -> None:
    folder.mkdir()
    make_csv(folder)
    make_messy_csv(folder)
    make_excel(folder / "orders.xlsx")
    make_pdf(folder / "orders.pdf")


def main() -> None:
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="尚未存在的输出目录")
    make_samples(parser.parse_args().folder)


if __name__ == "__main__":
    main()
