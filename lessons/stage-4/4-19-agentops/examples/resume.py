"""停下来等人确认，再接着跑：两次网络请求，还是同一次任务。"""

import asyncio

import use_solution  # noqa: F401
from agent import run_traced
from metrics import summarize
from pretend import PROMPTS, SlowDesk, mock_url, new_run, pretend
from state import Limits, decide
from store import Task, group_tasks
from tracing import Span
from view import find, summary_lines, tree_lines

# 浏览器为每个请求生成的 traceparent，中间 32 位是追踪编号
ASK = "00-5b8aa5a2d2c872e8321cf37308d69df2-051581bf3cb55c13-01"
CONFIRM = "00-9c3f1e7a40d64b7fa1c2d3e4f5061728-7a085853722dc6d2-01"


async def approve_later(url: str) -> list[Span]:
    # region resume
    spans: list[Span] = []
    run = new_run("发公告：周五停电", "prompt-v3")
    model, desk = pretend(url, PROMPTS["prompt-v3"]), SlowDesk()
    # 第一个请求：用户提问。模型要发公告，停下来等确认
    await run_traced(run, model, desk, Limits(), spans.extend, traceparent=ASK)
    print(f"第一个请求结束：{run.status}")

    await asyncio.sleep(0.8)  # 过了一会儿，用户改了正文，点了同意
    assert run.pending is not None
    decide(run, run.pending.waiting[0], True, by="user-7", changed=["text"])
    # 第二个请求：接着跑
    await run_traced(run, model, desk, Limits(), spans.extend, traceparent=CONFIRM)
    print(f"第二个请求结束：{run.status}")
    # endregion resume
    return spans


async def main(url: str) -> None:
    tasks: list[Task] = group_tasks(await approve_later(url))

    # region look
    trace_id = "9c3f1e7a40d64b7fa1c2d3e4f5061728"  # 前端的一条上报里写着它
    task = find(tasks, trace_id)[0]
    print(f"\n按 {trace_id[:8]} 找到 {len(task.segments)} 段、{len(task.spans)} 个步骤")
    print("\n".join(tree_lines(task)))
    for step in task.segments:
        print(f"第 {step.seq} 个步骤来自请求 {step.trace_id[:8]}")
    print("\n".join(summary_lines(summarize([task]))[2:4]))
    # endregion look


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock))
