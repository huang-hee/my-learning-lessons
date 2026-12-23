from codecs import BOM_UTF8
from pathlib import Path

from openpyxl import load_workbook
from pypdf import PdfReader

SAMPLES = Path(__file__).with_name("samples")


# region codec_errors
def show_bytes() -> None:
    print("第 ① 幕　字节怎样成为文本")
    print("有 UTF-8 BOM：", (SAMPLES / "with-bom.csv").read_bytes().startswith(BOM_UTF8))
    raw = b"A\xffB"
    for mode in ("strict", "replace", "backslashreplace", "ignore"):
        try:
            print(mode, repr(raw.decode("utf-8", errors=mode)))
        except UnicodeDecodeError:
            print(mode, "解码失败")


# endregion codec_errors


# region inspect_excel
def show_excel() -> None:
    print("\n第 ② 幕　Excel 的值、格式、公式缓存")
    path = SAMPLES / "orders.xlsx"
    book = load_workbook(path, read_only=True, data_only=False)
    try:
        sheet = book["Orders"]
        print("A2：", sheet["A2"].value, sheet["A2"].number_format)
        print("A3：", sheet["A3"].value, sheet["A3"].number_format)
        print("B2：", type(sheet["B2"].value).__name__)
        print("C4：", sheet["C4"].data_type, sheet["C4"].value)
        print("A5 到 A6：", sheet["A5"].value, sheet["A6"].value)
    finally:
        book.close()
    cached = load_workbook(path, read_only=True, data_only=True)
    try:
        print("C4 的缓存：", cached["Orders"]["C4"].value)
    finally:
        cached.close()


# endregion inspect_excel


# region inspect_pdf
def show_pdf() -> None:
    print("\n第 ③ 幕　PDF 的文字层")
    with (SAMPLES / "orders.pdf").open("rb") as source:
        for page, item in enumerate(PdfReader(source).pages, start=1):
            print(f"第 {page} 页")
            print(item.extract_text().rstrip())


# endregion inspect_pdf


def main() -> None:
    show_bytes()
    show_excel()
    show_pdf()


if __name__ == "__main__":
    main()
