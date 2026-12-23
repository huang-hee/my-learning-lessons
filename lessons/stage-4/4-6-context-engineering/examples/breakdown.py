"""一次请求里有什么，各占多少。不联网。"""

import use_solution  # noqa: F401
from compact import measure
from context import append, load
from tasks import SYSTEM, read_month, reply, user
from tokens import count_message, count_tools

if __name__ == "__main__":
    # region breakdown
    context = load([SYSTEM, user("去年的收入趋势怎样？"), *read_month(1), reply("只读到一个月。")])
    context = append(context, [user("找出收入最高的月份。")])
    for month in range(2, 10):
        context = append(context, read_month(month))

    parts = {"工具定义": count_tools(), **measure(context, count_message)}
    total = sum(parts.values())
    for name, used in parts.items():
        print(f"{used:>5}  {used / total:>4.0%}  {'#' * round(40 * used / total)} {name}")
    print(f"{total:>5}  合计")
    # endregion breakdown
