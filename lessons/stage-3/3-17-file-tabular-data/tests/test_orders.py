import csv
import io
import tracemalloc
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from types import ModuleType
from zipfile import ZipFile

from lesson_kit import assert_equal, assert_raises, call_within
from openpyxl import Workbook
from reportlab.pdfgen.canvas import Canvas

SAMPLES = Path(__file__).resolve().parents[1] / "examples" / "samples"
HEADER = "order_id,day,amount,note\r\n"
HEADER_ROW = ["order_id", "day", "amount", "note"]
AUDIT_HEADER = ["file", "line", "reason"]


def write_csv(path: Path, rows: list[tuple[str, ...]]) -> Path:
    with path.open("w", encoding="gb18030", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(HEADER_ROW)
        writer.writerows(rows)
    return path


def run(orders: ModuleType, *paths: Path) -> tuple[object, list[list[str]], list[list[str]]]:
    good, bad = io.StringIO(newline=""), io.StringIO(newline="")
    totals = call_within(lambda: orders.clean_orders(iter(paths), good, bad), seconds=3)
    good.seek(0)
    bad.seek(0)
    return totals, list(csv.reader(good)), list(csv.reader(bad))


def test_csv(csv_input: ModuleType, tmp_path: Path) -> None:
    """按 BOM 和约定编码读取 CSV，保留带引号的逗号与换行并标记记录起始行"""
    legacy = call_within(lambda: list(csv_input.csv_rows(SAMPLES / "legacy.csv")), seconds=2)
    bom = call_within(lambda: list(csv_input.csv_rows(SAMPLES / "with-bom.csv")), seconds=2)
    assert_equal(
        "引号内的逗号和换行仍属于同一个备注，下一条从第 4 行开始",
        expected=[
            (
                "legacy.csv",
                "2",
                ("00001", "2025-02-28", "￥１，２３４．５０", "一箱,分开装\r\n次日送"),
            ),
            ("legacy.csv", "4", ("00002", "03/04/2025", "18.00", "等确认日期")),
        ],
        actual=[(row.file, row.line, tuple(row.values)) for row in legacy[:2]],
    )
    assert_equal("BOM 不属于字段名", expected=["加急"], actual=[row.values[3] for row in bom])

    data = b"\xc2\xa9"  # 两种编码都能读出字符，但所得字符不同
    path = tmp_path / "both.csv"
    path.write_bytes(HEADER.encode() + b"00015,2025-01-01,1," + data + b"\n")
    rows = call_within(lambda: list(csv_input.csv_rows(path)), seconds=2)
    assert_equal(
        "没有 BOM 时按提供方的 GB18030 约定读取",
        expected=[data.decode("gb18030")],
        actual=[row.values[3] for row in rows],
    )
    path.write_bytes(HEADER.encode() + b"00015,2025-01-01,1,\xff\n")
    assert_raises(
        UnicodeDecodeError,
        lambda: list(csv_input.csv_rows(path)),
        note="非法字节应报解码错误，不能丢弃或替换",
        seconds=2,
    )

    path.write_bytes(
        HEADER.encode() + b'00015,2025-01-01,1,valid\n00016,2025-01-01,1,"unterminated\n'
    )
    assert_raises(
        (csv.Error, ValueError),
        lambda: list(csv_input.csv_rows(path)),
        note="引号未闭合时无法确认记录边界，应报文件错误",
        seconds=2,
    )


def test_amount(normalizers: ModuleType) -> None:
    """用 Decimal 解析全角数字、合法千分位和人民币符号"""
    for value, result in (
        ("￥１，２３４．５０", "1234.50"),
        ("9,007,199,254,740,993.01", "9007199254740993.01"),
        ("-¥3.20", "-3.20"),
        (0.1, "0.1"),
    ):
        amount = call_within(lambda: normalizers.parse_amount(value), seconds=1)  # noqa: B023
        assert_equal(f"{value!r} 应返回 Decimal", expected=Decimal, actual=type(amount))
        assert_equal(f"{value!r} 的金额应保持精确", expected=Decimal(result), actual=amount)

    for value in ("1,23", "0.001", "NaN", "12\n3", "$1", True):
        assert_raises(
            ValueError,
            lambda: normalizers.parse_amount(value),  # noqa: B023
            note=f"{value!r} 不符合约定的金额格式",
            seconds=1,
        )


def test_day(normalizers: ModuleType) -> None:
    """识别合法日期，多种解释得到不同日期时明确拒绝"""
    day = date(2024, 2, 29)
    for value in ("2024-02-29", "29/02/2024", "02/29/2024", datetime(2024, 2, 29), day):
        actual = call_within(lambda: normalizers.parse_day(value), seconds=1)  # noqa: B023
        assert_equal(f"{value!r} 的日期应一致", expected=(date, day), actual=(type(actual), actual))
    assert_equal(
        "交换月和日后仍是同一天，可以接受",
        expected=date(2025, 4, 4),
        actual=call_within(lambda: normalizers.parse_day("4/4/2025"), seconds=1),
    )
    error = assert_raises(
        ValueError,
        lambda: normalizers.parse_day("03/04/2025"),
        note="两种顺序都成立，应报告日期有歧义",
        seconds=1,
    )
    assert_equal("应区分有歧义和无效日期", expected="日期有歧义", actual=str(error))
    for bad_value in ("2025-02-29", "20250502", datetime(2025, 1, 1, 14), 45210):
        assert_raises(
            ValueError,
            lambda: normalizers.parse_day(bad_value),  # noqa: B023
            note=f"{bad_value!r} 不是合法的订单日期值",
            seconds=1,
        )


def test_excel(office_inputs: ModuleType, tmp_path: Path) -> None:
    """识别 Excel 日期、按明确格式补齐编号、标记公式和错误格并保留合并格的空值"""
    path = tmp_path / "cached.xlsx"
    # 在生成的 OOXML 里添一个公式缓存，识别公式不能依赖缓存是否为空。
    with ZipFile(SAMPLES / "orders.xlsx") as source, ZipFile(path, "w") as target:
        for member in source.namelist():
            data = source.read(member)
            if member == "xl/worksheets/sheet1.xml":
                old = b"<f>3+4</f><v />"
                assert_equal("样本原本无公式缓存", expected=True, actual=old in data)
                data = data.replace(old, b"<f>3+4</f><v>7</v>")
            target.writestr(member, data)
    rows = call_within(lambda: list(office_inputs.excel_rows(path)), seconds=2)
    assert_equal(
        "合并范围仍占两条，不能跳过工作表的行",
        expected=["2", "3", "4", "5", "6"],
        actual=[row.line for row in rows],
    )
    assert_equal(
        "显示格式 00000 的数值编号能补零，日期保持为日期对象",
        expected=("00005", datetime(2025, 4, 13)),
        actual=tuple(rows[0].values[:2]),
    )
    assert_equal(
        "普通数值编号缺少位数线索，含缓存的公式也要拒绝",
        expected=["编号位数无法确认", "包含公式"],
        actual=[rows[1].problem, rows[2].problem],
    )
    assert_equal(
        "合并区域只有左上角提供编号",
        expected=["00009", None],
        actual=[row.values[0] for row in rows[3:]],
    )

    dimension = tmp_path / "short-dimension.xlsx"
    with ZipFile(SAMPLES / "orders.xlsx") as source, ZipFile(dimension, "w") as target:
        for member in source.namelist():
            data = source.read(member)
            if member == "xl/worksheets/sheet1.xml":
                data = data.replace(b'<dimension ref="A1:D6"', b'<dimension ref="A1:D2"')
            target.writestr(member, data)
    try:
        positions = call_within(
            lambda: [row.line for row in office_inputs.excel_rows(dimension)], seconds=2
        )
    except ValueError:
        # 无法确认实际范围时，报告文件错误也能避免遗漏订单。
        pass
    else:
        assert_equal(
            "工作簿声明的范围比实际行数短，不能静默漏行",
            expected=["2", "3", "4", "5", "6"],
            actual=positions,
        )

    cell_types = tmp_path / "cell-types.xlsx"
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = "Orders"
    sheet.append(HEADER_ROW)
    sheet.append([5, "2025-04-13", 1, None])
    sheet.append([5.2, "2025-04-13", 1, "fraction"])
    sheet.append(["00006", "2025-04-13", 1, "=1+1"])
    sheet.append(["00007", "2025-04-13", 1, "#N/A"])
    sheet.append(["00008", "2025-04-13", 1, "#N/A"])
    sheet["A2"].number_format = sheet["A3"].number_format = "00000"
    sheet["D6"].data_type = "s"
    book.save(cell_types)
    book.close()

    # openpyxl 写入 5.0 时会序列化为 5。直接改写数字字面值来覆盖两种表示。
    decimal_id = tmp_path / "decimal-id.xlsx"
    with ZipFile(cell_types) as source, ZipFile(decimal_id, "w") as target:
        for member in source.namelist():
            data = source.read(member)
            if member == "xl/worksheets/sheet1.xml":
                data = data.replace(b"<v>5</v>", b"<v>5.0</v>")
            target.writestr(member, data)
    rows = call_within(lambda: list(office_inputs.excel_rows(decimal_id)), seconds=2)
    assert_equal(
        "带 00000 格式的 5.0 和 5 等价，缺省的备注格保持为空",
        expected=(("00005", "2025-04-13", 1, None), None),
        actual=(tuple(rows[0].values), rows[0].problem),
    )
    assert_equal("编号不能四舍五入，5.2 应标记为问题", expected=True, actual=bool(rows[1].problem))
    assert_equal(
        "备注列的公式也应标记；同样显示 #N/A 的普通文本应保持原样",
        expected=("包含公式", "包含 Excel 错误值", "#N/A", None),
        actual=(rows[2].problem, rows[3].problem, rows[4].values[3], rows[4].problem),
    )


def test_pdf(office_inputs: ModuleType, tmp_path: Path) -> None:
    """按约定的 PDF 文字模板读取订单，保留页码和文字行号"""
    rows = call_within(lambda: list(office_inputs.pdf_rows(SAMPLES / "orders.pdf")), seconds=2)
    assert_equal(
        "两页各有表头，记录的位置按页重新计行",
        expected=[
            ("1:2", "00001", "duplicate"),
            ("1:3", "00010", "store pickup"),
            ("2:2", "00011", "invalid day"),
            ("2:3", "00012", "refund"),
        ],
        actual=[(row.line, row.values[0], row.values[3]) for row in rows],
    )

    path = tmp_path / "no-text.pdf"
    document = Canvas(str(path), invariant=True)
    document.rect(10, 10, 100, 100, fill=1)
    document.showPage()
    document.save()
    assert_raises(
        ValueError,
        lambda: list(office_inputs.pdf_rows(path)),
        note="只有图形的页面不能按文字模板处理",
        seconds=2,
    )

    path = tmp_path / "blank-line.pdf"
    document = Canvas(str(path), invariant=True)
    text = document.beginText(50, 760)
    for line in (
        "order_id|day|amount|note",
        "00001|2025-01-02|3|first",
        " ",
        "00002|2025-01-03|4|second",
    ):
        text.textLine(line)
    document.drawText(text)
    document.showPage()
    document.save()
    rows = call_within(lambda: list(office_inputs.pdf_rows(path)), seconds=2)
    assert_equal(
        "空白行不产生订单，但后面的记录仍用原抽取行号",
        expected=[("1:2", "00001"), ("1:4", "00002")],
        actual=[(row.line, row.values[0]) for row in rows],
    )


def test_duplicate(orders: ModuleType, tmp_path: Path) -> None:
    """同编号保留第一条合法订单，后续合法记录进入拒收清单"""
    first = write_csv(
        tmp_path / "first.csv",
        [("00001", "2025-02-30", "1", ""), ("00001", "2025-02-28", "2", "")],
    )
    later = write_csv(
        tmp_path / "later.csv",
        [("00001", "2025-02-28", "2", ""), ("00001", "2025-02-28", "3", "")],
    )
    _, good, bad = run(orders, first, later)
    assert_equal(
        "同编号的坏记录不能占用名额，后续的相同值和冲突值都应拒收",
        expected=[
            [HEADER_ROW, ["00001", "2025-02-28", "2.00", ""]],
            [
                AUDIT_HEADER,
                ["first.csv", "2", "日期格式不符"],
                ["later.csv", "2", "编号重复"],
                ["later.csv", "3", "编号重复"],
            ],
        ],
        actual=[good, bad],
    )


def test_audit(orders: ModuleType, tmp_path: Path) -> None:
    """三种来源的每条记录都有去向，拒收记录列出文件、位置和原因"""
    short = write_csv(tmp_path / "short.csv", [("00013", "2025-01-01", "12")])
    totals, good, bad = run(
        orders, *(SAMPLES / name for name in ("legacy.csv", "orders.xlsx", "orders.pdf")), short
    )
    assert_equal(
        "统计应与两个导出各自的数据行一致",
        expected=((6, 8), 6, 8),
        actual=(totals, len(good) - 1, len(bad) - 1),
    )
    assert_equal(
        "每条拒收记录都能定位原文件和来源行",
        expected=[
            AUDIT_HEADER,
            ["legacy.csv", "4", "日期有歧义"],
            ["legacy.csv", "6", "金额格式不符"],
            ["orders.xlsx", "3", "编号位数无法确认"],
            ["orders.xlsx", "4", "包含公式"],
            ["orders.xlsx", "6", "编号必须是五位数字"],
            ["orders.pdf", "1:2", "编号重复"],
            ["orders.pdf", "2:2", "日期格式不符"],
            ["short.csv", "2", "列数不符"],
        ],
        actual=bad,
    )


def test_formula_output(orders: ModuleType, tmp_path: Path) -> None:
    """导出时为可能成为公式的备注和文件名加文本前缀，保留可区分的来源"""
    notes = ["=1+1", "+7", "-8", "@SUM(1)", "  ＝3+4", "\n\t普通", '普通, "引号"']
    data = [(f"{i:05d}", "2025-01-02", "-1.25", note) for i, note in enumerate(notes)]
    invalid = ("bad id", "2025-01-02", "12", "")
    path = write_csv(tmp_path / "=review.csv", [invalid, *data])
    prefixed = write_csv(tmp_path / "文本：=review.csv", [invalid])
    _, good, bad = run(orders, path, prefixed)
    assert_equal(
        "对危险备注加前缀，普通备注和经过验证的负金额保持原样",
        expected=[("-1.25", f"文本：{note}") for note in notes[:-1]] + [("-1.25", notes[-1])],
        actual=[(row[2], row[3]) for row in good[1:]],
    )
    assert_equal(
        "文件名要防公式，也要能区分原名已带前缀的另一个文件",
        expected=[
            AUDIT_HEADER,
            ["文本：=review.csv", "2", "编号必须是五位数字"],
            ["文本：文本：=review.csv", "2", "编号必须是五位数字"],
        ],
        actual=bad,
    )


class Sink(io.TextIOBase):
    def __init__(self) -> None:
        self.lines = 0

    def write(self, text: str) -> int:
        self.lines += text.count("\n")
        return len(text)


def test_streaming(orders: ModuleType, tmp_path: Path) -> None:
    """逐行处理大 CSV，不把全部记录或输出留在内存里"""
    path = tmp_path / "many.csv"
    count = 20_000
    with path.open("w", encoding="ascii", newline="") as source:
        source.write(HEADER)
        for i in range(count):
            line = f"{i:05d},2025-01-01,1,{i:05d}{'x' * 700}\r\n"
            source.write(line)
            source.write(line)

    good, bad = Sink(), Sink()
    tracemalloc.start()
    try:
        totals = call_within(lambda: orders.clean_orders(iter((path,)), good, bad), seconds=5)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()

    assert_equal("每个编号接收一次、拒收一次", expected=(count, count), actual=totals)
    assert_equal(
        "两份导出的行数（含表头）应与统计一致",
        expected=(count + 1, count + 1),
        actual=(good.lines, bad.lines),
    )
    # 容纳去重键与解析缓冲，低于完整接收结果所需的内存。
    limit = 8 * 1024 * 1024
    assert_equal(
        "长备注应随对应订单写出，避免在内存中保存整批日期、金额和备注",
        expected=f"Python 分配峰值低于 {limit} 字节",
        actual=f"Python 分配峰值低于 {limit} 字节" if peak < limit else f"实际峰值 {peak} 字节",
    )
