"""对比逐条裁剪、整轮裁剪与本地请求前缀。"""

import sys
from dataclasses import replace
from pathlib import Path

# demo 的工作目录由课程命令指向要展示的版本。
sys.path.insert(0, str(Path.cwd()))

from context_input import (  # noqa: E402
    Approval,
    Fact,
    Message,
    Request,
    Round,
    ToolCall,
    build_request,
    shared_prefix,
)
from teaching_tokens import count_tokens, request_tokens  # noqa: E402

SYSTEM = "只报告可追溯的报价。保存草稿要等待确认。"
CURRENT = (Message("user", "比较报价。草稿先等等。"),)
OLD: Round = (
    Message("user", "记录旧报价。"),
    Message("assistant", "", (ToolCall("old", "price", '{"sku":"old"}'),)),
    Message("tool", "已归档。" * 55, tool_call_id="old"),
    Message("assistant", "记录完成。"),
)
RECENT: Round = (
    Message("user", "查 A 和 B 的报价。"),
    Message(
        "assistant",
        "",
        (ToolCall("a", "price", '{"sku":"A"}'), ToolCall("b", "price", '{"sku":"B"}')),
    ),
    Message("tool", "B 报价 480 元。", tool_call_id="b"),
    Message("tool", "A 报价 520 元。", tool_call_id="a"),
    Message("assistant", "报价查询完成。"),
)
APPROVALS = (Approval("save-draft-17", "pending"),)
FACTS = (Fact("quote:A:17", "A 报价 520 元。"),)
SUMMARY = "之前看过报价，我记得 A 大概 500 元。"


def describe(messages: Round) -> str:
    labels = []
    for message in messages:
        if message.tool_calls:
            labels.append("调用(" + ",".join(call.id for call in message.tool_calls) + ")")
        elif message.role == "tool":
            labels.append(f"结果({message.tool_call_id})")
        else:
            labels.append("用户" if message.role == "user" else "回复")
    return " → ".join(labels)


# region budget-demo
def build_example() -> Request:
    recent_only = Request(SYSTEM, (RECENT,), APPROVALS, FACTS, SUMMARY, CURRENT)
    budget = count_tokens(recent_only)
    original = replace(recent_only, rounds=(OLD, RECENT))
    result = build_request(
        SYSTEM,
        original.rounds,
        CURRENT,
        input_budget=budget,
        count=count_tokens,
        approvals=APPROVALS,
        facts=FACTS,
        summary=SUMMARY,
    )
    print(
        f"输入预算 {budget} 片，原请求 {count_tokens(original)} 片，"
        f"实际构造 {count_tokens(result)} 片。"
    )
    return result


# endregion budget-demo


def main() -> None:
    print("第 ① 幕　逐条截尾和整轮裁剪")
    print("逐条只拿尾部 3 条：" + describe(RECENT[-3:]))
    result = build_example()
    for round_messages in result.rounds:
        print("实际保留的轮次：" + describe(round_messages))
    print("当前请求：" + result.current[0].content)

    print("\n第 ② 幕　确认、事实和摘要")
    for approval in result.approvals:
        print(f"确认记录 {approval.call_id}：{approval.status}")
    for fact in result.facts:
        print(f"事实 {fact.source}：{fact.text}")
    print(f"摘要：{result.summary}")

    print("\n第 ③ 幕　本地公共前缀")
    before = request_tokens(result)
    latest_changed = request_tokens(replace(result, current=(Message("user", "继续等待。"),)))
    system_changed = request_tokens(replace(result, system="只报告含税报价。"))
    history_cut = request_tokens(replace(result, rounds=()))
    print(f"只换当前请求：相同前缀 {shared_prefix(before, latest_changed)} 片")
    print(f"修改系统约束：相同前缀 {shared_prefix(before, system_changed)} 片")
    print(f"移除开头历史：相同前缀 {shared_prefix(before, history_cut)} 片")


if __name__ == "__main__":
    main()
