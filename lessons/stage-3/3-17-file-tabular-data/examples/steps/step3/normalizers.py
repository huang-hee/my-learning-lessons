# region header
import re
from collections import Counter
from collections.abc import Iterable
from datetime import date, datetime
from decimal import Decimal

from models import COLUMNS

# 全角的 ！到 ～ 与半角的 ! 到 ~ 一一对应，编码值相差 0xFEE0。
HALFWIDTH = {code: code - 0xFEE0 for code in range(0xFF01, 0xFF5F)}
HALFWIDTH |= {ord("　"): ord(" "), ord("￥"): ord("¥")}


def halfwidth(text: str) -> str:
    return text.translate(HALFWIDTH).strip()


def check_header(file: str, cells: Iterable[object]) -> None:
    names = ["" if cell is None else halfwidth(str(cell)) for cell in cells]
    while names and names[-1] == "":
        names.pop()
    if tuple(names) == COLUMNS:
        return
    counts = Counter(names)
    if not counts.keys() & set(COLUMNS):
        problem = "第一行不像表头，请检查有没有漏掉表头、分隔符是不是逗号"
    else:
        found = {
            "缺少": [name for name in COLUMNS if name not in counts],
            "重复": [name for name, count in counts.items() if count > 1],
            "多出": [name[:20] or "（空）" for name in counts if name not in COLUMNS],
        }
        parts = [f"{title} {'、'.join(items[:5])}" for title, items in found.items() if items]
        problem = "；".join(parts) or "列的顺序不对"
    raise ValueError(f"{file}：表头不符，{problem}。应为 {','.join(COLUMNS)}")


# endregion header


# region amount
MONEY = re.compile(r"-?¥?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?")


def parse_amount(value: object) -> Decimal:
    if not isinstance(value, (str, int, float, Decimal)) or isinstance(value, bool):
        raise ValueError("应为金额，例如 1234.50")
    text = halfwidth(str(value))
    if MONEY.fullmatch(text) is None:
        raise ValueError("金额格式不符，应写成 1234.50 或 1,234.50")
    return Decimal(text.replace("¥", "").replace(",", ""))


# endregion amount


# region day
CHINESE_DAY = re.compile(r"([0-9]{4})年([0-9]{1,2})月([0-9]{1,2})日")
YEAR_FIRST = re.compile(r"([0-9]{4})([-/.])([0-9]{1,2})\2([0-9]{1,2})")
YEAR_LAST = re.compile(r"([0-9]{1,2})/([0-9]{1,2})/([0-9]{4})")
DAY_HINT = "应写成 2025-04-13 这样的年-月-日"


def parse_day(value: object) -> date:
    if isinstance(value, datetime):
        if value.time() != datetime.min.time() or value.tzinfo is not None:
            raise ValueError(f"日期带了时刻或时区，{DAY_HINT}")
        return value.date()
    if isinstance(value, date):
        return value
    if not isinstance(value, str):
        raise ValueError(f"单元格不是日期，{DAY_HINT}")

    text = CHINESE_DAY.sub(r"\1-\2-\3", halfwidth(value))
    if match := YEAR_FIRST.fullmatch(text):
        orders = [(match[1], match[3], match[4])]
    elif match := YEAR_LAST.fullmatch(text):
        orders = [(match[3], match[1], match[2]), (match[3], match[2], match[1])]
    else:
        raise ValueError(f"日期格式不符，{DAY_HINT}")

    possible = set()
    for year, month, day in orders:
        try:
            possible.add(date(int(year), int(month), int(day)))
        except ValueError:
            continue
    if len(possible) > 1:
        raise ValueError(f"日期有歧义，月和日分不清，{DAY_HINT}")
    if not possible:
        raise ValueError("日历上没有这一天")
    return possible.pop()


# endregion day
