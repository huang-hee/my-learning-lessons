import asyncio
from collections.abc import AsyncGenerator

from fastapi import APIRouter, Request
from starlette.responses import Response

from agent_core.app import Core
from agent_core.store.events import is_terminal_event, list_events_after
from agent_core.store.runs import find_run
from agent_core.web.cursor import resolve_cursor
from agent_core.web.deps import CoreDep, Owner
from agent_core.web.errors import not_found
from agent_core.web.sse import HEARTBEAT_LINE, RETRY_LINE, EventStreamResponse, format_event

router = APIRouter()

REPLAY_BATCH = 100
"""补发时每次查多少条，每批之间让出事件循环。

一次把很长的历史全查出来、全发出去，期间事件循环一直被占着，其他连接的事件都要等。
批越大，其他连接等得越久；取值的实测对比见 projects/agent-core/python/README.md
的「SQLite 的用法」。
"""


@router.get("/runs/{run_id}/events")
async def stream_events(run_id: str, request: Request, core: CoreDep, owner: Owner) -> Response:
    run = find_run(core.db, run_id, owner)
    if run is None:
        raise not_found("任务")
    cursor = resolve_cursor(
        request.headers.get("last-event-id"), request.query_params.get("after"), run
    )
    if cursor is None:
        return Response(status_code=204)
    return EventStreamResponse(event_stream(core, run.id, cursor))


# region 事件流
async def event_stream(core: Core, run_id: str, after: int) -> AsyncGenerator[str, None]:
    """历史和实时用同一个循环：每次都从库里取，取完了再等下一次通知。"""
    yield RETRY_LINE
    last_sent = after
    heartbeat = core.config.heartbeat_ms / 1000
    with core.bus.subscribe(run_id) as signal:
        while not signal.closed:
            # 先清掉通知、再查库：查库之后写入的事件会重新点亮它
            signal.clear()
            batch = list_events_after(core.db, run_id, last_sent, REPLAY_BATCH)
            for event in batch:
                yield format_event(event)
                last_sent = event.seq
                if is_terminal_event(event):
                    return
            if batch:
                await asyncio.sleep(0)
                continue
            try:
                await asyncio.wait_for(signal.wait(), heartbeat)
            except TimeoutError:
                yield HEARTBEAT_LINE


# endregion 事件流
