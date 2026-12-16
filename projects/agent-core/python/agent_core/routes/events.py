import asyncio
from collections.abc import AsyncGenerator

from fastapi import APIRouter, Request
from starlette.responses import Response, StreamingResponse

from agent_core.app import Core
from agent_core.store.events import is_terminal_event, list_events_after
from agent_core.store.runs import find_run
from agent_core.web.cursor import resolve_cursor
from agent_core.web.deps import CoreDep, Owner
from agent_core.web.errors import not_found
from agent_core.web.sse import HEARTBEAT_LINE, RETRY_LINE, format_event

router = APIRouter()

REPLAY_BATCH = 100
"""补发时每次查多少条，每批之间让出事件循环。

一次把很长的历史全查出来、全发出去，期间事件循环一直被占着，其他连接的事件都要等。
批越大，其他连接等得越久；取值的实测对比见 README 的「SQLite 的用法」。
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
    return StreamingResponse(
        event_stream(core, run.id, cursor),
        media_type="text/event-stream",
        # 让 Nginx 等反向代理不要缓冲，事件才能立即到达客户端
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# region 事件流
async def event_stream(core: Core, run_id: str, after: int) -> AsyncGenerator[str, None]:
    """先补发游标之后已落库的事件，再转发实时事件，按序号不重不漏。

    1. 先订阅总线，再查库。反过来的话，查库和订阅之间写入的事件两边都拿不到，就漏了。
       这里分批查库，批与批之间会让出事件循环，执行器在这期间写入的事件只能靠订阅收到。
    2. 查库期间收到的实时事件在订阅的队列里排着，补发完再处理。
    3. 只发送序号大于已发送序号的事件：同一个事件可能既在查库结果里又从总线收到，丢掉重复的。

    客户端断开时，StreamingResponse 会取消这个生成器所在的任务，with 块退出、取消订阅；
    任务本身继续执行。
    """
    yield RETRY_LINE
    with core.bus.subscribe(run_id) as subscription:
        last_sent = after
        while batch := list_events_after(core.db, run_id, last_sent, REPLAY_BATCH):
            for event in batch:
                yield format_event(event)
                last_sent = event.seq
                # 终态事件之后不会再有事件，主动结束响应，连接随之关闭
                if is_terminal_event(event):
                    return
            # 光有 yield 不一定会让出：客户端读得快时，发送不需要等待，循环会一直跑下去
            await asyncio.sleep(0)

        heartbeat = core.config.heartbeat_ms / 1000
        while True:
            # timeout 只包住等待这一步，不跨过 yield：生成器停在 yield 时，
            # 到时间产生的取消会落到调用方（StreamingResponse）身上，而不是这里
            try:
                async with asyncio.timeout(heartbeat):
                    live = await subscription.next()
            except TimeoutError:
                yield HEARTBEAT_LINE
                continue
            # 订阅结束：服务正在退出，或者客户端读得太慢、积压超过上限。客户端重连后从数据库补发
            if live is None:
                return
            if live.seq <= last_sent:
                continue
            yield format_event(live)
            last_sent = live.seq
            if is_terminal_event(live):
                return


# endregion 事件流
