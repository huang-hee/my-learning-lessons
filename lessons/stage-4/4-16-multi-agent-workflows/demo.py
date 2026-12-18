"""从练习目录加载 workflow，展示虚构语料上的路由、并发、失败和取消。"""

import asyncio
import sys
from pathlib import Path

# lesson demo 以参考答案或学习者的练习目录为当前目录。
sys.path.insert(0, str(Path.cwd()))
from workflow import Evidence, EvidenceSet, Request, Source, run_workflow  # noqa: E402

from agents import research_agent, writer_agent  # noqa: E402


# region signals
async def show_success() -> None:
    print("第 1 幕｜速览只查手册")
    result = await run_workflow(Request("差旅报销", "brief"), research_agent, writer_agent)
    print_draft(result)

    print("\n第 2 幕｜对照时，两路调研都启动才放行")
    started: dict[Source, asyncio.Event] = {"handbook": asyncio.Event(), "faq": asyncio.Event()}

    async def research(topic: str, source: Source) -> EvidenceSet:
        print(f"调研开始：{source}")
        started[source].set()
        other: Source = "faq" if source == "handbook" else "handbook"
        await started[other].wait()
        evidence = await research_agent(topic, source)
        print(f"调研完成：{source}")
        return evidence

    async def write(request: Request, evidence: EvidenceSet) -> EvidenceSet:
        print("写作收到：" + "、".join(item.source for item in evidence))
        return await writer_agent(request, evidence)

    async with asyncio.timeout(1.5):
        result = await run_workflow(Request("差旅报销", "compare"), research, write)
        print_draft(result)


# endregion signals


def print_draft(result: EvidenceSet) -> None:
    if not result:
        print("无稿件")
        return
    for item in result:
        print(f"- {item.text} [{item.source}]")


async def show_unsupported() -> None:
    print("\n第 3 幕｜有来源名称也可能伪造证据")

    async def write(request: Request, evidence: EvidenceSet) -> EvidenceSet:
        return (Evidence("handbook", "三十日内可补交。"),)

    try:
        result = await run_workflow(Request("差旅报销", "brief"), research_agent, write)
    except ValueError as exc:
        print(f"拒绝交付：{exc}")
    else:
        print_draft(result)


async def show_failure() -> None:
    print("\n第 4 幕｜问答调研失败，工作流取消手册调研")
    handbook_started = asyncio.Event()

    async def research(topic: str, source: Source) -> EvidenceSet:
        if source == "faq":
            await handbook_started.wait()
            print("问答失败")
            raise OSError("问答资料暂不可读")
        try:
            handbook_started.set()
            await asyncio.Event().wait()
            return await research_agent(topic, source)
        finally:
            print("手册调研已清理")

    async with asyncio.timeout(1.5):
        try:
            await run_workflow(Request("差旅报销", "compare"), research, writer_agent)
        except* OSError as group:
            print("调用方收到调研错误：" + "、".join(str(error) for error in group.exceptions))


async def show_cancel() -> None:
    print("\n第 5 幕｜调用方在写作时取消整个工作流")
    writing_started = asyncio.Event()

    async def write(request: Request, evidence: EvidenceSet) -> EvidenceSet:
        try:
            writing_started.set()
            print("写作开始，等待结果")
            await asyncio.Event().wait()
            return evidence
        finally:
            print("写作已清理")

    async with asyncio.timeout(1.5):
        async with asyncio.TaskGroup() as group:
            task = group.create_task(
                run_workflow(Request("差旅报销", "brief"), research_agent, write)
            )
            watcher = group.create_task(writing_started.wait())
            finished, _ = await asyncio.wait(
                {task, watcher},
                return_when=asyncio.FIRST_COMPLETED,
            )
            if task in finished:
                watcher.cancel()
                return
            print("调用方请求取消")
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                print("调用方收到取消")


async def main() -> None:
    for scene in (show_success, show_unsupported, show_failure, show_cancel):
        try:
            await scene()
        except TimeoutError:
            print("仍在等任务，示例停止等待")
        except Exception as exc:
            print(f"工作流报错：{exc}")


if __name__ == "__main__":
    asyncio.run(main())
