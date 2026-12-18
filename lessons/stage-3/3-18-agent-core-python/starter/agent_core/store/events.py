import json
import sqlite3
from dataclasses import dataclass
from typing import Literal, get_args

from agent_core.db.transaction import Database
from agent_core.todo import unfinished

type EventType = Literal[
    "run.started",
    "message.delta",
    "message.completed",
    "tool.requested",
    "tool.approval_required",
    "tool.approval_resolved",
    "tool.completed",
    "tool.failed",
    "run.completed",
    "run.failed",
    "run.cancelled",
]

TERMINAL_EVENT_TYPES = frozenset({"run.completed", "run.failed", "run.cancelled"})


@dataclass(frozen=True, slots=True)
class RunEvent:
    run_id: str
    seq: int
    type: EventType
    data: dict[str, object]
    created_at: str


def is_terminal_event(event: RunEvent) -> bool:
    return event.type in TERMINAL_EVENT_TYPES


def to_json_text(value: object) -> str:
    """写进数据库、发给客户端的 JSON 文本。

    ensure_ascii=False：中文按原样保存，用 sqlite3 命令或 curl 看时能直接读；
    allow_nan=False：Python 默认会输出 NaN、Infinity，它们不是合法的 JSON，
    客户端解析会失败，宁可在这里报错。
    """
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


# region 写事件
def insert_event(
    db: Database, run_id: str, type: EventType, data: dict[str, object], created_at: str
) -> RunEvent:
    """序号取任务的 last_seq + 1，并在同一条路径里把 last_seq 更新为新序号。

    调用方必须在事务里调用，保证「读 last_seq、写事件、更新 last_seq」不会被别的写入打断。
    """
    raise unfinished(1, "store/events.py 的 insert_event")


# endregion 写事件


def list_events_after(db: Database, run_id: str, after_seq: int, limit: int) -> list[RunEvent]:
    """最多取 limit 条：补发很长的历史时分批读，每批之间让出事件循环（见 routes/events.py）。"""
    raise unfinished(1, "store/events.py 的 list_events_after")


EVENT_TYPES: dict[str, EventType] = {name: name for name in get_args(EventType.__value__)}
"""库里读出的字符串查这张表得到 EventType：不在取值范围内时立即报错。"""


def to_event(row: sqlite3.Row) -> RunEvent:
    raise unfinished(1, "store/events.py 的 to_event")
