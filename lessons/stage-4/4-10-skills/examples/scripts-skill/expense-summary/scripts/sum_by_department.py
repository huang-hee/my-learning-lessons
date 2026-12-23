"""从标准输入读 JSON 数组，按部门合计，结果写到标准输出。"""

import json
import sys
from decimal import Decimal, InvalidOperation

totals: dict[str, Decimal] = {}
for index, item in enumerate(json.load(sys.stdin), 1):
    try:
        amount = Decimal(item["amount"])
    except (KeyError, TypeError, InvalidOperation):
        sys.exit(f'第 {index} 项的 amount 要写成数字字符串，例如 "12.50"')
    totals[item["department"]] = totals.get(item["department"], Decimal(0)) + amount
print(json.dumps({name: f"{total:.2f}" for name, total in totals.items()}, ensure_ascii=False))
