"""让相同本地剧本分别通过手写循环和 LangGraph。"""

import os
import tempfile
from pathlib import Path

import graph_notice
import manual_notice
from file_saver import FileSaver
from fixtures_local import Outbox, read_policy, sample_tool, scripted_model, unavailable_tool
from langsmith import tracing_context
from manual import run_manual
from notice import Decision, Notice
from support import Tool, initial_state
from workflow import build_graph, run_graph


def show(label: str, request: str, lookup: Tool, *, max_rounds: int = 2) -> None:
    print(f"\n{label}")
    for name, run in (("手写", run_manual), ("框架", run_graph)):
        result = run(request, scripted_model, lookup, max_rounds=max_rounds)
        trace = " → ".join(result["trace"]) or "无事件"
        result_text = result["answer"] or result["error"] or "-"
        print(f"{name} {result['status']}（{result['rounds']} 轮）：{trace}")
        print(f"  {result_text}")


# region stream
def show_graph_updates() -> None:
    graph = build_graph(scripted_model, unavailable_tool)
    state = initial_state("差旅住宿限额？", max_rounds=2)
    with tracing_context(enabled=False, parent=False):
        for update in graph.stream(state, stream_mode="updates", version="v2"):
            if update["type"] == "updates":
                print("完成节点：" + "、".join(update["data"]))


# endregion stream


# region notice
def show_notice(decision: Decision) -> None:
    """每一步都重新创建要用的对象，模拟服务重启。"""

    def report(label: str, notice: Notice, outbox: Outbox) -> None:
        print(f"{label}：制度 {notice['policy']}，回执 {notice['receipt']}，发出 {outbox.count} 封")

    with tempfile.TemporaryDirectory() as folder:
        path, outbox = Path(folder) / "notice.json", Outbox()
        report("手写 停下", manual_notice.start_notice(path, "住宿", read_policy), outbox)
        report("手写 重启", manual_notice.resume_notice(path, decision, outbox.send), outbox)

        path, outbox = Path(folder) / "checkpoints.pickle", Outbox()
        graph = graph_notice.build_notice_graph(read_policy, outbox.send, FileSaver(path))
        report("框架 停下", graph_notice.start_notice(graph, "notice-1", "住宿"), outbox)
        graph = graph_notice.build_notice_graph(read_policy, outbox.send, FileSaver(path))
        report("框架 重启", graph_notice.resume_notice(graph, "notice-1", decision), outbox)


# endregion notice


def main() -> None:
    # LangChain 会因旧版追踪开关而报错，仅在本演示进程里清除。
    os.environ.pop("LANGCHAIN_TRACING", None)
    os.environ.pop("LANGCHAIN_HANDLER", None)
    show("第一幕：查询住宿限额", "差旅住宿限额？", sample_tool)
    show("第二幕：直接回答", "你好", sample_tool)
    show("第三幕：模型反复要求查询", "持续查询", sample_tool)
    show("第四幕：工具读取失败", "差旅住宿限额？", unavailable_tool)
    print("\n第五幕：工具失败时，框架报告执行过的节点")
    show_graph_updates()
    print("\n第六幕：等人批准时重启，然后同意")
    show_notice("approve")
    print("\n第七幕：等人批准时重启，然后拒绝")
    show_notice("reject")


if __name__ == "__main__":
    main()
