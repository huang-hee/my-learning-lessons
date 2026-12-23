"""interrupt 所在的节点恢复时从头重跑：前面的副作用会再做一次。不请求模型。"""

from typing import TypedDict

import use_solution  # noqa: F401
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt
from langsmith import tracing_context


class State(TypedDict):
    decision: str


# region ask
def ask(state: State) -> State:
    print("  给主管发了一条提醒")
    decision = interrupt("同意发送吗？")
    print(f"  收到决定：{decision}")
    return {"decision": decision}


# endregion ask


def main() -> None:
    builder = StateGraph(State)
    builder.add_node("ask", ask)
    builder.add_edge(START, "ask")
    graph = builder.compile(checkpointer=InMemorySaver())
    config = {"configurable": {"thread_id": "notice-1"}}
    print("第一次运行")
    graph.invoke({"decision": ""}, config)
    print("带着决定恢复")
    graph.invoke(Command(resume="approve"), config)


if __name__ == "__main__":
    with tracing_context(enabled=False, parent=False):
        main()
