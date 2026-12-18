# region amount
import re
import unicodedata
from datetime import date, datetime
from decimal import Decimal

MONEY = re.compile(r"-?¥?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?")


def parse_amount(value: object) -> Decimal:
    if not isinstance(value, (str, int, float, Decimal)) or isinstance(value, bool):
        raise ValueError("金额格式不符")
    text = unicodedata.normalize("NFKC", str(value)).strip()
    if MONEY.fullmatch(text) is None:
        raise ValueError("金额格式不符")
    return Decimal(text.replace("¥", "").replace(",", ""))


# endregion amount


# region day
def parse_day(value: object) -> date:
    if isinstance(value, datetime):
        if value.time() != datetime.min.time() or value.tzinfo is not None:
            raise ValueError("日期格式不符")
        return value.date()
    if isinstance(value, date):
        return value

    if not isinstance(value, str):
        raise ValueError("日期格式不符")
    text = value.strip()
    if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", text):
        try:
            return date.fromisoformat(text)
        except ValueError as error:
            raise ValueError("日期格式不符") from error

    if not re.fullmatch(r"[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}", text):
        raise ValueError("日期格式不符")
    first, second, year = map(int, text.split("/"))
    possible = set()
    for month, day in ((first, second), (second, first)):
        try:
            possible.add(date(year, month, day))
        except ValueError:
            continue
    if len(possible) > 1:
        raise ValueError("日期有歧义")
    if not possible:
        raise ValueError("日期格式不符")
    return possible.pop()


# endregion day
