"""Context 的各部分变成了哪几条消息。不联网。"""

from dataclasses import replace

import use_solution  # noqa: F401
from context import Approval, Fact, append, describe_state, load, to_messages
from tasks import SYSTEM, read_month, reply, user

if __name__ == "__main__":
    # region layout
    context = load([SYSTEM, user("一月收入多少？"), *read_month(1), reply("337 万元。")])
    context = append(context, [user("把结论发给财务。")])
    context = replace(
        context,
        summary="用户在核对去年的收入，只看含税口径。",
        state=describe_state(
            [Fact("report:1", "一月收入 337 万元")], [Approval("call_mail", "pending")]
        ),
    )
    for message in to_messages(context):
        calls = "（要求调用工具）" if message.get("tool_calls") else ""
        text = " ".join((message["content"] or calls).split())
        print(f"{message['role']:<9} {text[:75]}")
    # endregion layout
