import csv
import io
import re
import struct
import tracemalloc
from collections.abc import Callable, Sequence
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from types import ModuleType
from typing import Any
from zipfile import ZIP_DEFLATED, ZipExtFile, ZipFile

import pytest
from lesson_kit import assert_equal, assert_no_raise, assert_raises, call_within
from openpyxl import Workbook
from openpyxl.worksheet._read_only import ReadOnlyWorksheet
from reportlab.pdfgen.canvas import Canvas

SAMPLES = Path(__file__).resolve().parents[1] / "examples" / "samples"
HEADER = "order_id,day,amount,note\r\n"
HEADER_ROW = ["order_id", "day", "amount", "note"]
AUDIT_HEADER = ["file", "line", "column", "value", "reason"]


def write_csv(path: Path, rows: list[tuple[str, ...]]) -> Path:
    with path.open("w", encoding="gb18030", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(HEADER_ROW)
        writer.writerows(rows)
    return path


def write_book(path: Path, rows: Sequence[Sequence[object]], title: str = "Orders") -> Path:
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.title = title
    for row in rows:
        sheet.append(row)
    book.save(path)
    book.close()
    return path


def edit_sheet(source: Path, target: Path, edit: Callable[[bytes], bytes]) -> Path:
    """改写工作表的 XML，造出 openpyxl 自己写不出来的内容。"""
    member = "xl/worksheets/sheet1.xml"
    with ZipFile(source) as before, ZipFile(target, "w", ZIP_DEFLATED) as after:
        for name in before.namelist():
            data = before.read(name)
            if name == member:
                changed = edit(data)
                assert changed != data, "判题样本里没有要改写的内容"
                data = changed
            after.writestr(name, data)
    return target


def replace_sheet(source: Path, target: Path, old: bytes, new: bytes) -> Path:
    return edit_sheet(source, target, lambda data: data.replace(old, new))


def add_far_cells(data: bytes) -> bytes:
    """给每个数据行在最后一列 XFD 加一格。"""
    return re.sub(
        rb'(<row r="(\d+)".*?)</row>',
        lambda row: (
            row[0] if row[2] == b"1" else row[1] + b'<c r="XFD%b"><v>1</v></c></row>' % row[2]
        ),
        data,
    )


def pad_members(source: Path, target: Path, names: Sequence[str], size: int) -> Path:
    """在指定的几个部件末尾各垫 size 个空格。XML 末尾允许有空白，工作簿仍然有效。"""
    with ZipFile(source) as before, ZipFile(target, "w", ZIP_DEFLATED) as after:
        for name in before.namelist():
            padding = b" " * size if name in names else b""
            after.writestr(name, before.read(name) + padding)
    return target


def forge_size(source: Path, target: Path, name: str, claimed: int) -> Path:
    """把目录和文件头里登记的解压后大小改成 claimed，内容不动。"""
    with ZipFile(source) as archive:
        real = struct.pack("<I", archive.getinfo(name).file_size)
    data = source.read_bytes()
    assert data.count(real) == 2, "判题样本里登记大小的地方应有两处"
    target.write_bytes(data.replace(real, struct.pack("<I", claimed)))
    return target


def check_peak(call: Callable[[], object], limit: int, note: str) -> None:
    """运行 call，Python 分配的内存峰值应当低于 limit。"""
    tracemalloc.start()
    try:
        call()
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    wanted = f"Python 分配峰值低于 {limit} 字节"
    assert_equal(note, expected=wanted, actual=wanted if peak < limit else f"实际峰值 {peak} 字节")


def refuse_file(call: Callable[[], object], file: str, *, note: str) -> str:
    """整份文件应当被退回，说明里要有文件名。"""
    message = str(assert_raises(ValueError, call, note=note, seconds=3))
    assert_equal(
        f"{note}。退回时要说明是哪份文件，说明是 {message[:120]!r}",
        expected=f"说明里有 {file}",
        actual=f"说明里有 {file}" if file in message else "说明里没有文件名",
    )
    return message


def check_word(reason: str, word: str, note: str) -> None:
    """原因里应当有约定的词。"""
    wanted = f"原因里有「{word}」"
    assert_equal(
        note, expected=wanted, actual=wanted if word in reason else f"原因是 {reason[:120]!r}"
    )


def check_problem(row: Any, column: str, word: str, note: str) -> None:
    """读取器应当把这一行标成有问题：哪一列、原因里有哪个词。"""
    wanted = f"column 是 {column}，problem 不为空" + (f"且含「{word}」" if word else "")
    matched = row.column == column and bool(row.problem) and word in row.problem
    assert_equal(
        note,
        expected=wanted,
        actual=wanted if matched else f"column 是 {row.column!r}，problem 是 {row.problem!r}",
    )


def check_audit(rows: list[list[str]], expected: list[list[str]], note: str) -> None:
    """逐条比对拒收清单的前四列，说明里只出现第一条不一样的。"""
    assert_equal("拒收清单的表头", expected=AUDIT_HEADER, actual=rows[0] if rows else [])
    assert_equal(
        f"{note}。先看条数和位置",
        expected=[row[:2] for row in expected],
        actual=[row[:2] for row in rows[1:]],
    )
    for wanted, actual in zip(expected, rows[1:], strict=True):
        assert_equal(
            f"{note}。{wanted[0]} 的 {wanted[1]} 这一条，依次是文件、位置、列名、原值",
            expected=wanted,
            actual=actual[:4],
        )
        reason = actual[4].strip() if len(actual) == 5 else ""
        assert_equal(
            f"{wanted[0]} 的 {wanted[1]} 这一条，最后一列要写原因",
            expected="第 5 列有文字",
            actual="第 5 列有文字" if reason else f"这一行是 {actual!r}",
        )


def run(
    orders: ModuleType, *paths: Path, **options: object
) -> tuple[object, list[list[str]], list[list[str]]]:
    good, bad = io.StringIO(newline=""), io.StringIO(newline="")
    totals = call_within(lambda: orders.clean_orders(iter(paths), good, bad, **options), seconds=3)
    good.seek(0)
    bad.seek(0)
    return totals, list(csv.reader(good)), list(csv.reader(bad))


def test_csv(csv_input: ModuleType, tmp_path: Path) -> None:
    """按 BOM 和约定编码读取 CSV，保留带引号的逗号与换行并标记记录起始行"""
    legacy = assert_no_raise(
        lambda: list(csv_input.csv_rows(SAMPLES / "legacy.csv")),
        note="legacy.csv 没有 BOM，是约定的 GB18030 编码",
        seconds=2,
    )
    bom = assert_no_raise(
        lambda: list(csv_input.csv_rows(SAMPLES / "with-bom.csv")),
        note="with-bom.csv 开头有 UTF-8 的 BOM",
        seconds=2,
    )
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

    path = tmp_path / "broken.csv"
    path.write_bytes(HEADER.encode() + b"00015,2025-01-01,1,\xff\n")
    assert_raises(
        ValueError,
        lambda: list(csv_input.csv_rows(path)),
        note="备注里有 GB18030 不认识的字节 FF，不能丢掉或换成别的字符",
        seconds=2,
    )
    path.write_bytes(
        HEADER.encode() + b'00015,2025-01-01,1,valid\n00016,2025-01-01,1,"unterminated\n'
    )
    assert_raises(
        (csv.Error, ValueError),
        lambda: list(csv_input.csv_rows(path)),
        note="第二条的引号没有闭合，分不清记录到哪里结束，应抛出 ValueError 或 csv.Error",
        seconds=2,
    )


def check_garbled(csv_input: ModuleType, path: Path, note: str) -> None:
    """第 2 行的备注是一段 UTF-8。整份退回，或者把这一行标成有问题，都可以。"""
    try:
        rows = call_within(lambda: list(csv_input.csv_rows(path)), seconds=2)
    except ValueError:
        return
    wanted = "第 2 行标出 note 列有问题，或者整份退回"
    row = next((row for row in rows if row.line == "2"), None)
    marked = row is not None and row.problem and row.column == "note"
    assert_equal(
        f"{note}。这一行按 GB18030 能读出字，但全是乱码，不能照收",
        expected=wanted,
        actual=wanted if marked else f"第 2 行读成了 {row!r}",
    )


def test_encoding(csv_input: ModuleType, tmp_path: Path) -> None:
    """没有 BOM 又符合 UTF-8 的 CSV 先退回，混进来的 UTF-8 要标出来，指定编码后照指定的读"""

    def notes(path: Path, **options: str) -> list[str]:
        given = f"指定了 {options}，不要再自己猜" if options else "没有 BOM 也不像 UTF-8"
        rows = assert_no_raise(
            lambda: list(csv_input.csv_rows(path, **options)),
            note=f"{path.name} {given}，应当能读出来",
            seconds=2,
        )
        return [row.values[3] for row in rows]

    path = tmp_path / "exported.csv"
    record = "00015,2025-01-01,1,北京仓库发货\n"
    path.write_bytes((HEADER + record).encode("utf-8"))
    assert_raises(
        ValueError,
        lambda: list(csv_input.csv_rows(path)),
        note="文件是没有 BOM 的 UTF-8，备注是「北京仓库发货」。按 GB18030 也能读出字，"
        "但读出来是乱码，应退回确认，不能照收",
        seconds=2,
    )
    assert_equal(
        "同一份文件指定 encoding='utf-8' 后应读出原文",
        expected=["北京仓库发货"],
        actual=notes(path, encoding="utf-8"),
    )

    refuse_file(
        lambda: list(csv_input.csv_rows(path, encoding="utf8x")),
        path.name,
        note="encoding='utf8x' 是写错的编码名",
    )

    short = "煤".encode("gb18030")
    path.write_bytes(HEADER.encode() + b"00015,2025-01-01,1," + short + b"\n")
    assert_equal(
        "备注只有一个「煤」字，它的 GB18030 字节恰好也是合法的 UTF-8。"
        "指定 encoding='gb18030' 后要照指定的读",
        expected=["煤"],
        actual=notes(path, encoding="gb18030"),
    )

    path.write_bytes((HEADER + "00015,2025-01-01,1,ok\n").encode("ascii"))
    assert_equal(
        "整份文件只有英文和数字时，两种编码读出来一样，不用退回",
        expected=["ok"],
        actual=notes(path),
    )
    legacy = "00016,2025-01-01,1,上海仓库退货\n".encode("gb18030")
    mixed = tmp_path / "mixed.csv"
    mixed.write_bytes((HEADER + record).encode("utf-8") + legacy)
    check_garbled(csv_input, mixed, "第 2 行是 UTF-8、第 3 行是 GB18030，两份文件拼在了一起")
    mixed.write_bytes((HEADER + "00015,2025-01-01,1,急件\n").encode("utf-8") + legacy)
    check_garbled(csv_input, mixed, "第 2 行是 UTF-8，备注只有「急件」两个字，第 3 行是 GB18030")
    cut = tmp_path / "cut.csv"
    cut.write_bytes((HEADER + record).encode("utf-8")[:-3])
    check_garbled(csv_input, cut, "没有 BOM 的 UTF-8 文件没传完，最后一个字缺了两个字节")

    words = ["快件", "煤", "药品"]
    lines = [f"{index:05d},2025-01-01,1,{word}\n" for index, word in enumerate(words)]
    path.write_bytes((HEADER + "".join(lines)).encode("gb18030"))
    assert_equal(
        "没有 BOM、又不符合 UTF-8 时，按约定的 GB18030 读",
        expected=words,
        actual=notes(path),
    )
    marked = [row.values[3] for row in csv_input.csv_rows(path) if row.problem]
    assert_equal(
        "整份文件都是 GB18030，备注「煤」「药品」的字节碰巧也能按 UTF-8 解开。"
        "判断一格是不是混进来的 UTF-8 时，不能只看解不解得开，否则正常的订单会被拒收。"
        "这里列出被标成有问题的备注",
        expected=[],
        actual=marked,
    )


def test_amount(normalizers: ModuleType) -> None:
    """用 Decimal 解析全角数字、合法千分位和人民币符号"""
    for value, result in (
        ("￥１，２３４．５０", "1234.50"),
        ("9,007,199,254,740,993.01", "9007199254740993.01"),
        ("-¥3.20", "-3.20"),
        (0.1, "0.1"),
    ):
        amount = assert_no_raise(
            lambda: normalizers.parse_amount(value),  # noqa: B023
            note=f"金额 {value!r} 是约定的写法，应当接受",
            seconds=1,
        )
        assert_equal(f"{value!r} 应返回 Decimal", expected=Decimal, actual=type(amount))
        assert_equal(f"{value!r} 的金额应保持精确", expected=Decimal(result), actual=amount)

    for value in ("1,23", "0.001", "NaN", "12\n3", "$1", True, "12①"):
        assert_raises(
            ValueError,
            lambda: normalizers.parse_amount(value),  # noqa: B023
            note=f"{value!r} 不符合约定的金额格式，不能猜一个数出来",
            seconds=1,
        )


def test_day(normalizers: ModuleType) -> None:
    """识别合法日期，多种解释得到不同日期时明确拒绝"""
    day = date(2024, 2, 29)
    for value in (
        "2024-02-29",
        "2024/2/29",
        "2024.02.29",
        "2024年2月29日",
        "２０２４－０２－２９",
        "29/02/2024",
        "02/29/2024",
        datetime(2024, 2, 29),
        day,
    ):
        actual = assert_no_raise(
            lambda: normalizers.parse_day(value),  # noqa: B023
            note=f"日期 {value!r} 是约定的写法，应当接受",
            seconds=1,
        )
        assert_equal(
            f"{value!r} 只有一种读法，应得到 date 对象",
            expected=(date, day),
            actual=(type(actual), actual),
        )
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
    check_word(str(error), "歧义", "03/04/2025 的原因要和无效的日期区分开")
    for bad_value in ("2025-02-29", "20250502", datetime(2025, 1, 1, 14), 45210):
        assert_raises(
            ValueError,
            lambda: normalizers.parse_day(bad_value),  # noqa: B023
            note=f"{bad_value!r} 不是合法的订单日期值",
            seconds=1,
        )


def test_excel(office_inputs: ModuleType, tmp_path: Path) -> None:
    """识别 Excel 日期、按明确格式补齐编号、标记公式和错误格并保留合并格的空值"""
    # 添一个公式缓存，识别公式不能依赖缓存是否为空。
    path = replace_sheet(
        SAMPLES / "orders.xlsx",
        tmp_path / "cached.xlsx",
        b"<f>3+4</f><v />",
        b"<f>3+4</f><v>7</v>",
    )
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
    check_problem(rows[1], "order_id", "", "A3 是数字 6，没有 00000 格式，看不出原来是几位")
    check_problem(rows[2], "amount", "公式", "C4 是公式 =3+4，存着上次算出的 7，不能把 7 当成金额")
    assert_equal(
        "合并区域只有左上角提供编号",
        expected=["00009", None],
        actual=[row.values[0] for row in rows[3:]],
    )

    dimension = replace_sheet(
        SAMPLES / "orders.xlsx",
        tmp_path / "short-dimension.xlsx",
        b'<dimension ref="A1:D6"',
        b'<dimension ref="A1:D2"',
    )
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
    sheet.append([202504130000012000, "2025-04-13", 1, "long id"])
    sheet["A2"].number_format = sheet["A3"].number_format = "00000"
    sheet["D6"].data_type = "s"
    book.save(cell_types)
    book.close()

    # openpyxl 写入 5.0 时会序列化为 5。直接改写数字字面值来覆盖两种表示。
    decimal_id = replace_sheet(cell_types, tmp_path / "decimal-id.xlsx", b"<v>5</v>", b"<v>5.0</v>")
    rows = call_within(lambda: list(office_inputs.excel_rows(decimal_id)), seconds=2)
    assert_equal(
        "带 00000 格式的 5.0 和 5 等价，缺省的备注格保持为空",
        expected=(("00005", "2025-04-13", 1, None), None),
        actual=(tuple(rows[0].values), rows[0].problem),
    )
    check_problem(rows[1], "order_id", "", "编号 5.2 不是整数，不能四舍五入成 00005")
    check_problem(rows[2], "note", "公式", "备注列也可能有公式，这一格是 =1+1")
    check_problem(rows[3], "note", "错误", "备注列有一个 Excel 错误值 #N/A")
    assert_equal(
        "显示成 #N/A 的普通文字是客户写的备注，应原样保留",
        expected=("#N/A", None),
        actual=(rows[4].values[3], rows[4].problem),
    )
    check_problem(rows[5], "order_id", "", "18 位编号存成了数字，Excel 只留前 15 位，不能当成编号")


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

    path = tmp_path / "broken.pdf"
    path.write_bytes((SAMPLES / "orders.pdf").read_bytes()[:300])
    refuse_file(
        lambda: list(office_inputs.pdf_rows(path)),
        path.name,
        note="PDF 只传了开头 300 字节",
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


def test_workbook_limits(
    models: ModuleType, office_inputs: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """工作簿解压后的合计大小、行号或列数超过上限时退回，边读边数，不等读完"""

    def read(path: Path, limits: object) -> str:
        return f"读出 {sum(1 for _ in office_inputs.excel_rows(path, limits))} 条记录"

    def refuse(path: Path, limits: object, note: str) -> None:
        refuse_file(lambda: read(path, limits), path.name, note=note)

    record: list[object] = ["00001", "2025-01-02", 1, "a"]
    book = write_book(tmp_path / "book.xlsx", [HEADER_ROW, record])
    small = models.Limits(unpacked_bytes=1024 * 1024)
    size, peak = 8 * 1024 * 1024, 4 * 1024 * 1024

    unpacked = 0
    update_crc = ZipExtFile._update_crc  # type: ignore[attr-defined]

    def measured(self: Any, data: bytes) -> None:
        nonlocal unpacked
        unpacked += len(data)
        update_crc(self, data)

    # 解压出来的每一块都会经过这里更新校验值。
    monkeypatch.setattr(ZipExtFile, "_update_crc", measured)
    bomb = pad_members(book, tmp_path / "bomb.xlsx", ["xl/workbook.xml"], size)
    check_peak(
        lambda: refuse(
            bomb,
            small,
            f"xlsx 只有 {bomb.stat().st_size} 字节，解压后超过 8 MB，上限设为 1 MB",
        ),
        peak,
        "超过上限要立刻停。把每个文件完整解压出来再量长度，内存已经用掉了",
    )
    prompt = "超过 1 MB 不久就停，没有把剩下的内容解压完"
    assert_equal(
        "每读一块就和上限比较。全部读完才比较，内存虽然没涨，时间已经花掉了",
        expected=prompt,
        actual=prompt if unpacked < peak else f"停下来之前已经解压了 {unpacked} 字节",
    )

    forged = forge_size(bomb, tmp_path / "forged.xlsx", "xl/workbook.xml", 900)
    check_peak(
        lambda: refuse(
            forged,
            small,
            "xlsx 里的 xl/workbook.xml 解压后超过 8 MB，目录里却登记成 900 字节。上限设为 1 MB",
        ),
        peak,
        "目录里的大小是对方写的，可以造假。要在交给 openpyxl 之前自己分块读一遍，"
        "数实际读出的字节。openpyxl 会把 xl/workbook.xml 整个解压",
    )

    parts = ["docProps/app.xml", "docProps/core.xml"]
    split = pad_members(book, tmp_path / "split.xlsx", parts, 700 * 1024)
    refuse(split, small, "xlsx 里有两个文件，解压后各 700 KB，合计超过 1 MB 的上限")
    found = assert_no_raise(
        lambda: read(split, models.Limits(unpacked_bytes=2 * 1024 * 1024)),
        note="同一份工作簿，上限改成 2 MB 就应当正常读取",
        seconds=3,
    )
    assert_equal("上限 2 MB 时应读出那一条记录", expected="读出 1 条记录", actual=found)

    jump = replace_sheet(book, tmp_path / "jump.xlsx", b'<row r="2">', b'<row r="1048576">')
    refuse(
        jump,
        models.Limits(rows=1000),
        "工作表里只写了两行，第二行的行号却是 1048576，中间都是空行。"
        "上限设为 1000 行，数行号时空行也要算",
    )

    count, last = 100, 16384
    narrow = write_book(tmp_path / "narrow.xlsx", [HEADER_ROW, *[record] * count])
    wide = edit_sheet(narrow, tmp_path / "wide.xlsx", add_far_cells)
    cells = 0
    read_row = ReadOnlyWorksheet._get_row

    def counted(*args: Any, **options: Any) -> Any:
        nonlocal cells
        row = read_row(*args, **options)
        cells += len(row)
        return row

    monkeypatch.setattr(ReadOnlyWorksheet, "_get_row", counted)
    refuse(
        wide,
        models.Limits(),
        f"xlsx 只有 {wide.stat().st_size} 字节，{count} 行数据各在 XFD 列多一格，"
        "openpyxl 会把中间补满，"
        f"一行就有 {last} 格。这份文件要整份退回，不能逐行处理，也不能不提示就丢掉 XFD 列",
    )
    early = "发现超宽的行就停，没有读完整张表"
    assert_equal(
        f"工作表有 {count} 行超宽，读到第一行就该停",
        expected=early,
        actual=early if cells <= last * 10 else f"停下来之前已经读了 {cells} 格",
    )


def test_headers(csv_input: ModuleType, office_inputs: ModuleType, tmp_path: Path) -> None:
    """表头或工作表不符时说明是哪份文件、差哪一列，整行空白不算记录"""
    path = tmp_path / "orders.csv"

    def read_csv(text: str) -> list[Any]:
        path.write_bytes(text.encode("gb18030"))
        return list(csv_input.csv_rows(path))

    for header, column in (
        ("order_id,day,note", "amount"),
        ("order_id,day,amount,day", "day"),
        ("order_id,day,amount,note,remark", "remark"),
    ):
        text = f"{header}\r\n"
        message = refuse_file(
            lambda: read_csv(text),  # noqa: B023
            path.name,
            note=f"表头是 {header}，和约定的四列不符",
        )
        wanted = f"说明里点出 {column}"
        found = column in message.split("应为")[0]
        assert_equal(
            f"表头是 {header} 时，说明里要点出有问题的那一列",
            expected=wanted,
            actual=wanted if found else f"说明是 {message[:120]!r}",
        )

    message = refuse_file(
        lambda: read_csv("00001,2025-01-02,1,请放在门卫室\r\n"),
        path.name,
        note="文件没有表头，第一行就是数据",
    )
    clean = "说明里没有客户填的内容"
    assert_equal(
        "没有表头时，第一行是客户的数据。说明会写进日志，不能把整行内容带出去",
        expected=clean,
        actual=clean if "门卫室" not in message else f"说明是 {message[:120]!r}",
    )

    messy = " order_id ,day,ａｍｏｕｎｔ,note\r\n\r\n00001,2025-01-02,1,a\r\n,,,\r\n"
    rows = call_within(lambda: read_csv(messy + "00002,2025-01-02,1,b\r\n\r\n"), seconds=2)
    assert_equal(
        "表头的前后空格和全角字母不影响认列。CSV 里的空行和只有逗号的行不算记录，行号照原文件数",
        expected=[("3", "00001"), ("5", "00002")],
        actual=[(row.line, *row.values[:1]) for row in rows],
    )

    try:
        rows = call_within(
            lambda: read_csv("order_id,day,amount,note,\r\n00001,2025-01-02,1,a,\r\n"), seconds=2
        )
    except ValueError:
        # 表头多一个逗号就整份退回，也说得清楚。
        pass
    else:
        assert_equal(
            "表头和数据行的末尾都多一个逗号，多出来的是空格子。"
            "表头既然放过了，数据行也要去掉末尾的空格子，否则整份文件逐行被拒",
            expected=[("00001", "2025-01-02", "1", "a")],
            actual=[tuple(row.values) for row in rows],
        )

    book = write_book(
        tmp_path / "blank.xlsx",
        [
            [" order_id", "day", "amount", "note "],
            ["00001", "2025-01-02", 1, "a"],
            [None, None, None, None],
            ["00002", "2025-01-02", 1, "b"],
        ],
    )
    rows = call_within(lambda: list(office_inputs.excel_rows(book)), seconds=2)
    assert_equal(
        "Excel 里整行没有值的行不算记录，后面的行号照工作表数",
        expected=[("2", "00001"), ("4", "00002")],
        actual=[(row.line, *row.values[:1]) for row in rows],
    )

    book = write_book(tmp_path / "renamed.xlsx", [HEADER_ROW], title="Sheet1")
    refuse_file(
        lambda: list(office_inputs.excel_rows(book)),
        book.name,
        note="工作簿里没有名为 Orders 的工作表",
    )

    book = tmp_path / "photos.xlsx"
    with ZipFile(book, "w") as archive:
        archive.writestr("readme.txt", "不是工作簿")
    refuse_file(
        lambda: list(office_inputs.excel_rows(book)),
        book.name,
        note="普通的 ZIP 文件改名成了 .xlsx",
    )

    book = write_book(tmp_path / "good.xlsx", [HEADER_ROW, ["00001", "2025-01-02", 1, "a"]])
    for old, new, reason in (
        (b'r="A2"', b'r="AAAA2"', "有一格的坐标是 AAAA2，Excel 没有这一列"),
        (b't="n"><v>1</v>', b't="s"><v>999</v>', "有一格引用了第 999 条共享文字，这一条不存在"),
    ):
        broken = replace_sheet(book, tmp_path / "broken.xlsx", old, new)
        refuse_file(
            lambda: list(office_inputs.excel_rows(broken)),  # noqa: B023
            broken.name,
            note=f"工作表内容损坏，{reason}",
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
        "同编号的第一条日期无效，不能占用名额，应接收后面第一条合法的",
        expected=[HEADER_ROW, ["00001", "2025-02-28", "2.00", ""]],
        actual=good,
    )
    check_audit(
        bad,
        [
            ["first.csv", "2", "day", "2025-02-30"],
            ["later.csv", "2", "order_id", "00001"],
            ["later.csv", "3", "order_id", "00001"],
        ],
        "后面再出现同编号的合法记录，内容相同或不同都应拒收",
    )
    check_word(bad[2][4], "重复", "重复的编号要和写错的编号区分开")


def test_audit(orders: ModuleType, tmp_path: Path) -> None:
    """三种来源的每条记录都有去向，拒收记录列出文件、位置、列名、原值和原因"""
    short = write_csv(tmp_path / "short.csv", [("00013", "2025-01-01", "12")])
    totals, good, bad = run(
        orders, *(SAMPLES / name for name in ("legacy.csv", "orders.xlsx", "orders.pdf")), short
    )
    assert_equal(
        "统计应与两个导出各自的数据行一致",
        expected=((6, 8), 6, 8),
        actual=(totals, len(good) - 1, len(bad) - 1),
    )
    check_audit(
        bad,
        [
            ["legacy.csv", "4", "day", "03/04/2025"],
            ["legacy.csv", "6", "amount", "1,23"],
            ["orders.xlsx", "3", "order_id", "6"],
            ["orders.xlsx", "4", "amount", "文本：=3+4"],
            ["orders.xlsx", "6", "order_id", ""],
            ["orders.pdf", "1:2", "order_id", "00001"],
            ["orders.pdf", "2:2", "day", "2025-02-30"],
            ["short.csv", "2", "", ""],
        ],
        "每条拒收记录都要能对照原件。列数不符时没有具体的列，列名和原值留空",
    )


def test_formula_output(orders: ModuleType, tmp_path: Path) -> None:
    """导出时为可能成为公式的备注、文件名和原值加文本前缀，保留可区分的来源"""
    notes = ["=1+1", "+7", "-8", "@SUM(1)", "  ＝3+4", "\n\t普通", '普通, "引号"']
    data = [(f"{i:05d}", "2025-01-02", "-1.25", note) for i, note in enumerate(notes)]
    invalid = ("=bad", "2025-01-02", "12", "")
    path = write_csv(tmp_path / "=review.csv", [invalid, *data])
    prefixed = write_csv(tmp_path / "文本：=review.csv", [invalid])
    _, good, bad = run(orders, path, prefixed)
    assert_equal(
        "对危险备注加前缀，普通备注和经过验证的负金额保持原样",
        expected=[("-1.25", f"文本：{note}") for note in notes[:-1]] + [("-1.25", notes[-1])],
        actual=[(row[2], row[3]) for row in good[1:]],
    )
    check_audit(
        bad,
        [
            ["文本：=review.csv", "2", "order_id", "文本：=bad"],
            ["文本：文本：=review.csv", "2", "order_id", "文本：=bad"],
        ],
        "拒收清单里的文件名和原值也要防公式，还要能区分原名已带前缀的另一个文件",
    )


def test_limits(models: ModuleType, orders: ModuleType, tmp_path: Path) -> None:
    """文件大小或行数超过上限时退回整份文件，传入的上限对每种来源都有效"""
    text = ("00001", "2025-01-02", "1", "a")

    path = write_csv(tmp_path / "large.csv", [text] * 100)
    refuse_file(
        lambda: run(orders, path, limits=models.Limits(file_bytes=500)),
        path.name,
        note=f"文件有 {path.stat().st_size} 字节，上限设为 500 字节",
    )
    path = write_csv(tmp_path / "rows.csv", [text] * 4)
    refuse_file(
        lambda: run(orders, path, limits=models.Limits(rows=3)),
        path.name,
        note="CSV 有 4 行数据，上限设为 3 行",
    )
    totals, _, _ = run(orders, path, limits=models.Limits(rows=4))
    assert_equal("4 行数据、上限也是 4 行时应正常处理", expected=(1, 3), actual=totals)

    book = write_book(
        tmp_path / "book.xlsx",
        [HEADER_ROW, *[[f"{index:05d}", "2025-01-02", 1, "a"] for index in range(4)]],
    )
    note = "工作簿有 4 行数据，上限也是 4 行，应正常处理。表头占的那一行不算数据"
    totals, _, _ = assert_no_raise(
        lambda: run(orders, book, limits=models.Limits(rows=4)), note=note, seconds=3
    )
    assert_equal(note, expected=(4, 0), actual=totals)
    refuse_file(
        lambda: run(orders, book, limits=models.Limits(unpacked_bytes=1000)),
        book.name,
        note="传给 clean_orders 的 unpacked_bytes 是 1000 字节，工作簿解压后超过它",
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
    count = 6_000
    with path.open("w", encoding="ascii", newline="") as source:
        source.write(HEADER)
        for i in range(count):
            line = f"{i:05d},2025-01-01,1,{i:05d}{'x' * 700}\r\n"
            source.write(line)
            source.write(line)

    good, bad = Sink(), Sink()
    tracemalloc.start()
    try:
        totals = call_within(lambda: orders.clean_orders(iter((path,)), good, bad), seconds=8)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()

    assert_equal("每个编号接收一次、拒收一次", expected=(count, count), actual=totals)
    assert_equal(
        "两份导出的行数（含表头）应与统计一致",
        expected=(count + 1, count + 1),
        actual=(good.lines, bad.lines),
    )
    # 容纳去重键与解析缓冲，低于攒齐全部接收结果所需的内存。
    limit = 3 * 1024 * 1024
    assert_equal(
        f"文件有 {path.stat().st_size} 字节。读一条写一条，内存里只需要留下接收过的编号，"
        "把整份文件一次读进来、或者把记录攒成列表都会超过",
        expected=f"Python 分配峰值低于 {limit} 字节",
        actual=f"Python 分配峰值低于 {limit} 字节" if peak < limit else f"实际峰值 {peak} 字节",
    )
