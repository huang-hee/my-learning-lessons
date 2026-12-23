"""日期交给 strptime 逐个格式试，全角转换逐字判断。"""

import re
import unicodedata
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from models import COLUMNS

FORMATS = ("%Y-%m-%d", "%Y/%m/%d", "%Y.%m.%d", "%Y年%m月%d日", "%m/%d/%Y", "%d/%m/%Y")


def halfwidth(text):
    pairs = ((char, unicodedata.normalize("NFKC", char)) for char in text)
    wide = {"F", "W"}
    return "".join(
        new if unicodedata.east_asian_width(old) in wide and new.isascii() else old
        for old, new in pairs
    ).strip()


def check_header(file, cells):
    names = [halfwidth(str(cell or "")) for cell in cells]
    if names[: len(COLUMNS)] == list(COLUMNS) and not any(names[len(COLUMNS) :]):
        return
    if not set(names) & set(COLUMNS):
        raise ValueError(f"{file} 缺少表头")
    wrong = [name for name in {*names, *COLUMNS} if names.count(name) != COLUMNS.count(name)]
    shown = ", ".join(sorted(name[:10] for name in wrong)) or "顺序"
    raise ValueError(f"{file} 的表头有问题，请检查这些列：{shown}")


def parse_amount(value):
    if type(value) not in (str, int, float, Decimal):
        raise ValueError("金额要写成数字")
    text = halfwidth(str(value)).replace("￥", "¥")
    sign, text = ("-", text[1:]) if text.startswith("-") else ("", text)
    text = text.removeprefix("¥")
    whole, dot, cents = text.partition(".")
    groups = whole.split(",")
    grouped = len(groups) > 1
    if grouped and not (1 <= len(groups[0]) <= 3 and all(len(part) == 3 for part in groups[1:])):
        raise ValueError("千分位的逗号位置不对")
    if (dot and len(cents) not in (1, 2)) or not re.fullmatch("[0-9]+", "".join(groups) + cents):
        raise ValueError("金额只能有数字、千分位和两位小数")
    try:
        return Decimal(f"{sign}{''.join(groups)}{dot}{cents}")
    except InvalidOperation as error:
        raise ValueError("金额写法不对") from error


def parse_day(value):
    if type(value) is date:
        return value
    if isinstance(value, datetime):
        if (value.hour, value.minute, value.second, value.microsecond) != (0, 0, 0, 0):
            raise ValueError("日期里带了时刻")
        return date(value.year, value.month, value.day)
    if not isinstance(value, str):
        raise ValueError("这一格不是日期")
    days = set()
    for pattern in FORMATS:
        try:
            days.add(datetime.strptime(halfwidth(value), pattern).date())
        except ValueError:
            pass
    match list(days):
        case [day]:
            return day
        case []:
            raise ValueError("读不出日期")
        case _:
            raise ValueError("这个日期有歧义")
