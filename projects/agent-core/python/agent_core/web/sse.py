from collections.abc import AsyncGenerator

from anyio import CancelScope
from starlette.responses import StreamingResponse
from starlette.types import Receive, Scope, Send

from agent_core.store.events import RunEvent, to_json_text
from agent_core.web.serialize import event_json


class EventStreamResponse(StreamingResponse):
    def __init__(self, events: AsyncGenerator[str, None]) -> None:
        super().__init__(
            events,
            media_type="text/event-stream",
            # 让 Nginx 等反向代理不要缓冲，事件才能立即到达客户端
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )
        self._events = events

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            # 断开也可能发生在发送数据时，生成器仍停在 yield，必须显式关闭。
            with CancelScope(shield=True):
                await self._events.aclose()


# region SSE 格式
def format_event(event: RunEvent) -> str:
    """一条 SSE 消息：id 是序号，供客户端断线后用 Last-Event-ID 续传；以空行结束。

    JSON 里的 \\n、\\r 都会被转义，data 一定只有一行。
    """
    return f"id: {event.seq}\nevent: {event.type}\ndata: {single_line(event)}\n\n"


def single_line(event: RunEvent) -> str:
    """\\u2028、\\u2029、\\x85 在 JSON 字符串里可以不转义，SSE 也不把它们当换行；
    但按 str.splitlines() 分行的客户端（如 httpx 的 aiter_lines）会在这里断开，
    一行 JSON 被切成两半。它们只会出现在 JSON 字符串里，换成转义写法后 JSON 的值不变。
    """
    text = to_json_text(event_json(event))
    for char in LINE_LIKE:
        text = text.replace(char, f"\\u{ord(char):04x}")
    return text


LINE_LIKE = ("\u2028", "\u2029", "\x85")


RETRY_LINE = "retry: 1000\n\n"
"""告诉客户端断线后等 1 秒再重连。"""

HEARTBEAT_LINE = ": ping\n\n"
"""冒号开头的行是注释，客户端会忽略；定期发送，防止中间的代理因连接空闲而断开它。"""
# endregion SSE 格式
