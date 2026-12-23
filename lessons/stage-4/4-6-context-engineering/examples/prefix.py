"""改动哪里，决定了还有多少前缀能复用。不联网。"""

import json

import use_solution  # noqa: F401
from bill import request_pieces, shared_prefix
from chat import ChatMessage
from compact import clear_results
from context import append, load, to_messages
from store import Store
from tasks import SYSTEM, read_month, user
from tokens import pieces
from tools import tool_definitions

if __name__ == "__main__":
    # region prefix
    months = [message for month in range(1, 7) for message in read_month(month)]
    context = load([SYSTEM, user("找出收入最高的月份。"), *months])
    old = to_messages(context)
    base = request_pieces(old)

    timed: ChatMessage = {**SYSTEM, "content": f"现在是 10:32。{SYSTEM['content']}"}
    reordered = pieces(tool_definitions()[::-1]) + base[len(pieces(tool_definitions())) :]
    changes = {
        "在末尾追加一组往返": request_pieces(to_messages(append(context, read_month(7)))),
        "系统提示开头写上当前时间": request_pieces([timed, *old[1:]]),
        "两个工具定义换了顺序": reordered,
        "清掉最早三组的结果": request_pieces(to_messages(clear_results(context, 3, Store()))),
    }
    print(f"上一次请求共 {len(base)} 片")
    for title, request in changes.items():
        same = shared_prefix(base, request)
        print(f"{title}：开头 {same} 片相同，占上一次的 {same / len(base):.0%}")
    # endregion prefix
    assert json.dumps(old) == json.dumps(to_messages(context))
