"""框架版：检查点记住进行到哪一步，interrupt 停下来等人。"""

from typing import Any, cast

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Command, interrupt
from langsmith import tracing_context
from notice import Decision, Notice, Read, Send, new_notice, notice_text

type NoticeGraph = CompiledStateGraph[Notice, None, Notice, Notice]


# region build
def build_notice_graph(read: Read, send: Send, saver: BaseCheckpointSaver[Any]) -> NoticeGraph:
    def look_up(state: Notice) -> dict[str, str]:
        return {"policy": read(state["topic"])}

    def ask(state: Notice) -> dict[str, Decision]:
        # 恢复时这个节点从第一行重跑，所以它只负责问，不做别的
        return {"decision": interrupt({"text": notice_text(state)})}

    def deliver(state: Notice, config: RunnableConfig) -> dict[str, str]:
        return {"receipt": send(notice_text(state), config["configurable"]["thread_id"])}

    graph: StateGraph[Notice, None, Notice, Notice] = StateGraph(Notice)
    graph.add_node("look_up", look_up)
    graph.add_node("ask", ask)
    graph.add_node("deliver", deliver)
    graph.add_edge(START, "look_up")
    graph.add_edge("look_up", "ask")
    graph.add_conditional_edges(
        "ask", lambda state: state["decision"], {"approve": "deliver", "reject": END}
    )
    graph.add_edge("deliver", END)
    return graph.compile(checkpointer=saver)


# endregion build


# region start
def start_notice(graph: NoticeGraph, thread_id: str, topic: str) -> Notice:
    """查制度，停在等人批准。"""
    config: RunnableConfig = {"configurable": {"thread_id": thread_id}}
    with tracing_context(enabled=False, parent=False):
        return graph.invoke(new_notice(topic), config, version="v2", durability="sync").value


# endregion start


# region resume
def resume_notice(graph: NoticeGraph, thread_id: str, decision: Decision) -> Notice:
    """收到决定，或者重启之后接着做。已经做完的，再调用也不会重发。"""
    config: RunnableConfig = {"configurable": {"thread_id": thread_id}}
    with tracing_context(enabled=False, parent=False):
        snapshot = graph.get_state(config)
        if snapshot.interrupts:
            graph.invoke(Command(resume=decision), config, version="v2", durability="sync")
        elif snapshot.next:  # 有节点没做完，不用再给决定
            graph.invoke(None, config, version="v2", durability="sync")
        return cast(Notice, graph.get_state(config).values)


# endregion resume
