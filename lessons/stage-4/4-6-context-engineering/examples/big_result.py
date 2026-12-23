"""大结果存到外面，消息里只留开头和编号，需要时按编号读回来。不联网。"""

import use_solution  # noqa: F401
from chat import ChatMessage
from compact import offload
from store import Store, saved_in
from tokens import count_message
from tools import report_text

if __name__ == "__main__":
    # region big-result
    store = Store()
    year = "\n".join(report_text(month) for month in range(1, 13))
    message: ChatMessage = {"role": "tool", "tool_call_id": "call_1", "content": year}
    short = offload(message, store, longest=1500, excerpt=30)
    print(f"原来 {count_message(message)}，现在 {count_message(short)}")
    print(short["content"])

    saved = saved_in(short["content"] or "")
    assert saved
    print(f"read_saved 读回 1200 字之后的一页：{store.read(saved, 1200)[:60]}…")
    # endregion big-result
