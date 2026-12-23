"""框架版：检查点记住进行到哪一步，interrupt 停下来等人。"""

from typing import Any, cast

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.graph import END, StateGraph
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Command, interrupt
from langsmith import tracing_context
from notice import Decision, Notice, Read, Send, new_notice, notice_text

type NoticeGraph = CompiledStateGraph[Notice, None, Notice, Notice]


# region build
def build_notice_graph(read: Read, send: Send, saver: BaseCheckpointSaver[Any]) -> NoticeGraph:
    def look_up(state: Notice) -> dict[str, str]:
        return {"policy": read(state["topic"])}

    def ask(state: Notice) -> Command[str]:
        decision = interrupt(notice_text(state))
        return Command(
            update={"decision": decision}, goto="deliver" if decision == "approve" else END
        )

    def deliver(state: Notice, config: RunnableConfig) -> dict[str, str]:
        key = "notice/" + config["configurable"]["thread_id"]
        return {"receipt": send(notice_text(state), key)}

    graph: StateGraph[Notice, None, Notice, Notice] = StateGraph(Notice)
    graph.add_node("look_up", look_up)
    graph.add_node("ask", ask, destinations=("deliver", END))
    graph.add_node("deliver", deliver)
    graph.set_entry_point("look_up")
    graph.add_edge("look_up", "ask")
    graph.set_finish_point("deliver")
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
    config: RunnableConfig = {"configurable": {"thread_id": thread_id}}
    with tracing_context(enabled=False, parent=False):
        waiting = graph.get_state(config).next
        if waiting:
            command = Command(resume=decision) if waiting == ("ask",) else None
            graph.invoke(command, config)
        return cast(Notice, graph.get_state(config).values)


# endregion resume
