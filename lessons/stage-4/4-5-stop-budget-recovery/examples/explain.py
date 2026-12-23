"""停下之后给用户的交代：做完了什么，要核对什么，能不能继续。请求本机的模拟模型。"""

import asyncio
import json

import use_solution  # noqa: F401
from agent import run_agent
from chat import chat_model, read_tool_calls
from desk import Desk, Fault, JsonObject
from lesson_kit import start_mock_llm
from state import Limits, Run, start_run

WEATHER: JsonObject = {"name": "get_weather", "arguments": {"city": "上海"}}
EMAIL: JsonObject = {"name": "send_email", "arguments": {"to": "小林", "text": "周五休息"}}

# region explain
NEXT = {
    "waiting_approval": "等你确认之后继续。",
    "uncertain_write": "核对之后可以继续。",
    "step_limit": "还没做完，可以继续。",
    "budget": "还没做完，追加预算后可以继续。",
    "timeout": "时间到了，可以继续。",
    "cancelled": "已经按你的要求停下，可以继续。",
    "repeated": "没有进展，请补充信息或换个说法。",
    "tool_failures": "工具一直出错，先看看工具。",
}
REASONS = {
    "llm_rate_limited": "模型服务繁忙，请稍后再试。",
    "llm_quota_exhausted": "模型服务的额度用完了，请联系管理员。",
}


def explain(run: Run) -> list[str]:
    done = [row.label for row in run.ledger if row.kind != "model" and row.status == "ok"]
    lines = [f"已经做完：{'、'.join(done) or '还没有'}。"]
    if run.pending:
        for call_id, name, arguments in read_tool_calls(run.pending.assistant):
            if call_id in run.pending.unsure:
                lines.append(f"请核对有没有做成：{name} {arguments}")
    if run.error:  # 最近一次请求模型失败的原因，比 status 更具体
        lines.append(REASONS.get(run.error.code, "模型服务出错了，请稍后再试。"))
    if run.status in NEXT:
        lines.append(NEXT[run.status])
    return lines


# endregion explain


async def main(base_url: str) -> None:
    batch = json.dumps([WEATHER, EMAIL], ensure_ascii=False)
    lost: dict[str, list[Fault]] = {"send_email": ["lost_reply"]}
    cases = [
        ("邮件发出去了，没有回应", f"[[scenario:call-tool]] {batch}", Limits(), lost),
        ("只许请求一次", f"[[scenario:call-tool]] {batch}", Limits(steps=1), {}),
        ("一直被限流", "[[scenario:rate-limit]]", Limits(steps=1), {}),
    ]
    for title, prompt, limits, faults in cases:
        run = start_run(prompt)
        await run_agent(run, chat_model(base_url), Desk(faults=faults), limits)
        print(f"{title}（{run.status}）")
        for line in explain(run):
            print(f"  {line}")


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
