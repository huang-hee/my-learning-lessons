"""回调的参数方向相反：能收更宽类型的函数，可以当收更窄类型的用。"""

# region source
from collections.abc import Callable


class Event:
    def __init__(self, session: str) -> None:
        self.session = session


class ToolEvent(Event):
    def __init__(self, session: str, tool: str) -> None:
        super().__init__(session)
        self.tool = tool


def on_event(handler: Callable[[Event], None]) -> None:
    handler(Event("s1"))


def on_tool_event(handler: Callable[[ToolEvent], None]) -> None:
    handler(ToolEvent("s1", "search"))


def log_session(event: Event) -> None:
    print("会话", event.session)


def log_tool(event: ToolEvent) -> None:
    print("工具", event.tool)


on_tool_event(log_session)
on_event(log_tool)
# endregion source
