from collections.abc import AsyncGenerator

from fastapi import APIRouter, Request
from starlette.responses import Response

from agent_core.app import Core
from agent_core.store.runs import find_run
from agent_core.todo import unfinished
from agent_core.web.cursor import resolve_cursor
from agent_core.web.deps import CoreDep, Owner
from agent_core.web.errors import not_found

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
    raise unfinished(3, "routes/events.py 的 event_stream")


# region 事件流
async def event_stream(core: Core, run_id: str, after: int) -> AsyncGenerator[str, None]:
    """先补发游标之后已落库的事件，再转发实时事件，按序号不重不漏。

    1. 先订阅总线，再查库。反过来的话，查库和订阅之间写入的事件两边都拿不到，就漏了。
       这里分批查库，批与批之间会让出事件循环，执行器在这期间也会继续写事件。
    2. 查库期间收到的实时事件在订阅的队列里排着，补发完再处理。
    3. 发给客户端的序号必须连续。两个来源的事件都从同一处发出，那里逐条核对：已经发过的丢掉，
       中间缺了的不发，回去从库里补。客户端只记得最后收到的序号，跳过的那几条重连也要不回来。

    队列溢出时重建订阅，在同一连接上从最后已发送的序号继续补发。
    服务退出时可以少发：没补发完就直接结束，剩下的由客户端重连后续传。
    客户端断开时，响应关闭生成器，with 块退出、取消订阅；后台任务本身继续执行。
    """
    raise unfinished(3, "routes/events.py 的 event_stream")
    yield ""


# endregion 事件流
