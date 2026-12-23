"""从一条「没帮助」到一道评测题：找到记录、复现、写成题、改提示词、过上线门槛。

后面写一个目录，就把两份回归报告存进去，再用 ops.py 判断能不能上线。
"""

import asyncio
import sys
from pathlib import Path

import use_solution  # noqa: F401
from agent import run_traced
from chat import read_tool_calls
from metrics import summarize
from ops import gate
from pretend import PROMPTS, SlowDesk, mock_url, new_run, pretend
from replay import Answer, Case, Replay, Report, Result, compare_versions, save_report
from state import Limits, Run
from store import Task
from tracing import Span
from view import tree_lines

QUESTION = "上海市今天天气怎么样？"

# region cases
CASES = (
    Case("city-suffix", QUESTION, Answer("上海 22 度，多云。", "get_weather 上海")),
    Case("weather", "北京今天天气怎么样？", Answer("北京 15 度，晴。", "get_weather 北京")),
    Case("sum", "12+30 等于多少？", Answer("等于 42。", "calculator 12+30")),
    Case("no-data", "武汉市今天天气怎么样？", Answer("查不到。", None)),
)
MUST_PASS = ("city-suffix", "sum")
TOKEN_LIMIT = 500
# endregion cases


async def ask(url: str, question: str, version: str) -> tuple[Run, Task]:
    spans: list[Span] = []
    run, model = new_run(question, version), pretend(url, PROMPTS[version])
    await run_traced(run, model, SlowDesk(), Limits(), spans.extend, prompt_version=version)
    return run, Task(run.id, tuple(spans))


# region observe
def evidence(run: Run) -> str | None:
    """答案的依据：最后一次成功的工具调用。没调用、调用失败，都是没有依据。"""
    failed = {m.get("tool_call_id") for m in run.messages if '"error"' in (m["content"] or "")}
    calls = [
        f"{name} {arguments.split(':')[1].strip(' "}')}"
        for message in run.messages
        for call_id, name, arguments in read_tool_calls(message)
        if call_id not in failed
    ]
    return calls[-1] if calls else None


async def replay(url: str, version: str) -> Replay:
    """用一个版本的提示词，把整套题真的跑一遍。"""
    results = []
    for case in CASES:
        run, task = await ask(url, case.question, version)
        metrics = summarize([task])
        used = None if metrics.unreported else int(metrics.tokens_per_task or 0)
        results.append(Result(case.case_id, Answer(run.answer, evidence(run)), used))
    return Replay(version, "mock", "weather-1", "eval-2", "default", tuple(results))


# endregion observe


def show(report: Report) -> None:
    print(f"\n{report.before_version} → {report.after_version}")
    for row in report.rows:
        print(f"  {row.case_id}：{row.outcome}，{row.before.tokens} → {row.after.tokens} token")
    decision = gate(report, MUST_PASS, TOKEN_LIMIT)
    print(f"  {'放行' if decision.allowed else '阻止：' + '；'.join(decision.reasons)}")


async def main(url: str, folder: Path | None) -> None:
    # region find
    traces: dict[str, Task] = {}
    run, task = await ask(url, QUESTION, "prompt-v1")
    traces[task.run_id] = task

    feedback = {"run_id": run.id, "helpful": False}  # 页面上每条回答都带着自己的 run_id
    found = traces[str(feedback["run_id"])]
    print(f"① 找到记录：{found.about('prompt_version')}，用户看到的是「{run.answer}」")
    print("\n".join(tree_lines(found)))
    # endregion find

    # region reproduce
    again = [(await ask(url, QUESTION, "prompt-v1"))[0].answer for _ in range(5)]
    print(f"② 用同一版提示词再问 5 次，{again.count('查不到。')} 次查不到")
    # endregion reproduce

    print("③ 写成评测题，④ 改提示词，每一版都和 v1 逐题比")
    baseline = await replay(url, "prompt-v1")
    for version in ("prompt-v2", "prompt-v3"):
        report = compare_versions(CASES, baseline, await replay(url, version))
        show(report)
        if folder:
            save_report(report, folder / f"report-{version}.json")


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock, Path(sys.argv[1]) if len(sys.argv) > 1 else None))
