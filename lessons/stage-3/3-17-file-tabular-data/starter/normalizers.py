from datetime import date
from decimal import Decimal


def parse_amount(value: object) -> Decimal:
    raise ValueError("金额格式不符")


def parse_day(value: object) -> date:
    raise ValueError("日期格式不符")
