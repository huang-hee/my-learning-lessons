"""检查点里有什么，同一个 thread_id 再运行一次会怎样。不请求模型。"""

import operator
from typing import Annotated, TypedDict

import use_solution  # noqa: F401
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langsmith import tracing_context


class State(TypedDict):
    question: str
    seen: Annotated[list[str], operator.add]


# region play
def main() -> None:
    builder = StateGraph(State)
    builder.add_node("look_up", lambda state: {"seen": [f"查 {state['question']}"]})
    builder.add_node("reply", lambda state: {"seen": [f"答 {state['question']}"]})
    builder.add_edge(START, "look_up")
    builder.add_edge("look_up", "reply")
    graph = builder.compile(checkpointer=InMemorySaver())

    first = {"configurable": {"thread_id": "chat-1"}}
    other = {"configurable": {"thread_id": "chat-2"}}
    for title, question, config in (
        ("chat-1", "住宿", first),
        ("chat-1 再来一次", "交通", first),
        ("chat-2", "交通", other),
    ):
        print(f"{title}：{graph.invoke({'question': question, 'seen': []}, config)['seen']}")

    print("chat-1 的检查点，新的在前")
    history = list(graph.get_state_history(first))
    for snapshot in history:
        step = (snapshot.metadata or {}).get("step")
        print(f"  第 {step} 步，接下来 {snapshot.next or '结束'}，seen {snapshot.values['seen']}")

    before_reply = next(s for s in history if s.next == ("reply",))
    print(f"从第 2 个问题的 reply 之前再跑：{graph.invoke(None, before_reply.config)['seen']}")


# endregion play


if __name__ == "__main__":
    with tracing_context(enabled=False, parent=False):
        main()
