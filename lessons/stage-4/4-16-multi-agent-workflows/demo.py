"""从练习目录加载 workflow 和 engine，展示路线、漏来源、失败、取消，和同一流程的图。不请求模型。"""

import asyncio
import json
import sys
from pathlib import Path

LESSON = Path(__file__).resolve().parent
# lesson demo 以参考答案或学习者的练习目录为当前目录
sys.path.insert(0, str(Path.cwd()))
from engine import run_graph  # noqa: E402
from graph import Event, decide, release, retry, start_run  # noqa: E402
from workflow import EvidenceSet, Rejected, Report, Request, Source, run_workflow  # noqa: E402

from agents import research_agent, writer_agent  # noqa: E402
from nodes import node_types  # noqa: E402


def print_report(report: Report) -> None:
    if not report.items:
        print("  没有稿件")
    for item in report.items:
        print(f"  - {item.text} [{item.source}]")
    if report.missing:
        print(f"  缺少的来源：{'、'.join(report.missing)}")


async def broken_faq(topic: str, source: Source) -> EvidenceSet:
    if source == "faq":
        print("  问答库断线")
        raise ConnectionError("问答库读不出来")
    try:
        await asyncio.sleep(0.05)
        return await research_agent(topic, source)
    finally:
        print("  手册调研结束")


async def show_brief() -> None:
    print("第 1 幕　速览只查手册")
    print_report(await run_workflow(Request("差旅报销", "brief"), research_agent, writer_agent))


async def show_left_out() -> None:
    print("\n第 2 幕　对照稿漏掉了问答库")

    async def handbook_only(request: Request, evidence: EvidenceSet) -> EvidenceSet:
        return tuple(item for item in evidence if item.source == "handbook")

    try:
        request = Request("差旅报销", "compare")
        print_report(await run_workflow(request, research_agent, handbook_only))
    except Rejected as error:
        print(f"  不交付：{error}")


async def show_failure() -> None:
    print("\n第 3 幕　问答库读不出来")
    for allow_gaps in (False, True):
        print(f"  允许带缺口：{allow_gaps}")
        request = Request("差旅报销", "compare", allow_gaps)
        try:
            print_report(await run_workflow(request, broken_faq, writer_agent))
        except* OSError as errors:
            print(f"  不交付：{errors.exceptions[0]}")


async def show_cancel() -> None:
    print("\n第 4 幕　写作时，调用方取消")
    writing = asyncio.Event()

    async def slow_writer(request: Request, evidence: EvidenceSet) -> EvidenceSet:
        try:
            writing.set()
            await asyncio.sleep(3600)
            return evidence
        finally:
            print("  写作清理完了")

    request = Request("差旅报销", "brief")
    task = asyncio.create_task(run_workflow(request, research_agent, slow_writer))
    await asyncio.wait({task, asyncio.create_task(writing.wait())}, return_when="FIRST_COMPLETED")
    task.cancel()
    try:
        await task
        print("  没有等到取消")
    except asyncio.CancelledError:
        print("  调用方收到取消")


async def show_graph() -> None:
    print("\n第 5 幕　同一个流程，写成图再跑")
    graph = json.loads((LESSON / "report.json").read_text(encoding="utf-8"))
    types = node_types(broken_faq, writer_agent)
    workflow = release("travel-report", 3, graph, types)
    run = start_run(workflow, {"request": {"topic": "差旅报销", "mode": "compare"}})

    def show(event: Event) -> None:
        data = event["data"]
        note = f"：{data['error']['message']}" if "error" in data else ""
        note += "（沿用）" if data.get("reused") else ""
        print(f"  {event['type']} {data.get('node_id', '')}{note}")

    await run_graph(run, workflow, types, show)
    if run.status != "failed":
        print(f"  停在 {run.status}")
        return
    print("  —— 问答库修好了，重试 ——")
    run, types = retry(run, []), node_types(research_agent, writer_agent)
    await run_graph(run, workflow, types, show)
    decide(run, "review", True, show)
    await run_graph(run, workflow, types, show)


async def main() -> None:
    for scene in (show_brief, show_left_out, show_failure, show_cancel, show_graph):
        try:
            async with asyncio.timeout(5):
                await scene()
        except TimeoutError:
            print("  等了 5 秒没有结果，这一幕停在这里")
        except Exception as error:
            print(f"  报错：{type(error).__name__}：{error}")


if __name__ == "__main__":
    asyncio.run(main())
