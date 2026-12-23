from io import BytesIO

from openpyxl import Workbook, load_workbook

# region long_ids
ORDER = "202504130000012345"

book = Workbook()
sheet = book.active
assert sheet is not None
sheet["A1"] = ORDER
# 在 Excel 的常规格子里键入这 18 位数字，存下的是前 15 位加三个 0。
sheet["A2"] = 202504130000012000
sheet["A2"].number_format = "0"
stream = BytesIO()
book.save(stream)

for cell in load_workbook(stream).worksheets[0]["A"]:
    print(cell.coordinate, repr(cell.value), "和原编号一致：", str(cell.value) == ORDER)
# endregion long_ids

# region float
print("float 装不下：", int(float(ORDER)))
print("CSV 里另存过的：", int(float("2.02504E+17")))
# endregion float
