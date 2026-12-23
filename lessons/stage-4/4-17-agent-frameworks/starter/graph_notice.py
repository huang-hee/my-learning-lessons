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
    graph: StateGraph[Notice, None, Notice, Notice] = StateGraph(Notice)
    graph.add_edge(START, END)  # TODO 第 4 步
    return graph.compile(checkpointer=saver)


# endregion build


# region start
def start_notice(graph: NoticeGraph, thread_id: str, topic: str) -> Notice:
    """查制度，停在等人批准。"""
    return new_notice(topic)  # TODO 第 4 步


# endregion start


# region resume
def resume_notice(graph: NoticeGraph, thread_id: str, decision: Decision) -> Notice:
    """收到决定，或者重启之后接着做。已经做完的，再调用也不会重发。"""
    return new_notice("")  # TODO 第 4 步


# endregion resume
