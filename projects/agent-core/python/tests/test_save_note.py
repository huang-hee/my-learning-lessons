"""工具写入的数据和它的 tool.completed 事件、tool 消息：要么都在，要么都不在。"""

import asyncio
from collections.abc import Callable
from pathlib import Path

import httpx
import pytest

from agent_core.app import Core, open_core
from agent_core.clock import now
from agent_core.config import load_config
from agent_core.db.database import open_database
from agent_core.db.transaction import Database
from agent_core.runner.deps import ExecutorDeps
from agent_core.runner.tool_call import execute_tool
from agent_core.store.outcomes import Cancelled
from agent_core.store.runs import get_run, insert_run
from agent_core.store.sessions import Session, insert_session
from agent_core.store.tool_calls import insert_tool_call
from agent_core.tools.registry import TOOLS

NOTE: dict[str, object] = {"title": "标题", "content": "正文"}


def count(db: Database, table: str) -> int:
    (value,) = db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()
    assert isinstance(value, int)
    return value


async def save_note(tmp_path: Path, interrupt: Callable[[Core, asyncio.Task[object]], None]) -> str:
    """执行一次 save_note，工具返回后、结果记录前调用 interrupt，返回写进数据库的内容。"""
    config = load_config({"API_KEYS": "k", "DB_PATH": str(tmp_path / "a.db")})
    db = open_database(config.db_path)
    async with open_core(config, db, httpx.MockTransport(lambda _: httpx.Response(500))) as core:
        insert_session(db, Session(id="ses_1", owner="o", created_at=now()))
        insert_run(
            db, run_id="run_1", owner="o", session_id="ses_1", input="保存",
            idempotency_key=None, request_hash="h", created_at=now(),
        )  # fmt: skip
        core.events.mark_started("run_1")
        insert_tool_call(
            db, call_id="call_1", run_id="run_1", name="save_note", arguments="{}", created_at=now()
        )
        chat = core.executor._deps.chat
        deps = ExecutorDeps(config, db, core.events, core.active_runs, chat)
        task: asyncio.Task[object] = asyncio.create_task(
            execute_tool(deps, get_run(db, "run_1"), TOOLS["save_note"], "call_1", NOTE)
        )
        await asyncio.sleep(0)  # 开始执行，停在等待工具结果的地方
        interrupt(core, task)
        await asyncio.wait([task])
        completed = [
            type for (type,) in db.execute("SELECT type FROM events") if type == "tool.completed"
        ]
        result = f"笔记 {count(db, 'notes')} 消息 {count(db, 'messages')} 事件 {len(completed)}"
    db.close()
    return result


def nothing(core: Core, task: asyncio.Task[object]) -> None:
    pass


def finish_only(core: Core, task: asyncio.Task[object]) -> None:
    core.events.finish("run_1", Cancelled())


def finish_and_cancel(core: Core, task: asyncio.Task[object]) -> None:
    core.events.finish("run_1", Cancelled())
    task.cancel()


@pytest.mark.parametrize(
    ("interrupt", "expected"),
    [
        (nothing, "笔记 1 消息 1 事件 1"),
        (finish_only, "笔记 0 消息 0 事件 0"),
        (finish_and_cancel, "笔记 0 消息 0 事件 0"),
    ],
)
async def test_note_is_saved_with_its_event(
    tmp_path: Path, interrupt: Callable[[Core, asyncio.Task[object]], None], expected: str
) -> None:
    assert await save_note(tmp_path, interrupt) == expected
