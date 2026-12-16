import re

from agent_core.store.runs import Run, is_terminal
from agent_core.web.errors import ApiError

DIGITS = re.compile(r"[0-9]+")


# region 续传游标
def resolve_cursor(last_event_id: str | None, after: str | None, run: Run) -> int | None:
    """决定从哪个序号之后开始推送；返回 None 表示任务已结束、也没有更多事件，应当返回 204。

    请求头 Last-Event-ID 优先：浏览器和大多数 SSE 客户端重连时自动带它，
    而 after 是首次连接时写在地址里的，重连时地址不变，不能反映最新进度。
    """
    # 不写成 after or "0"：空字符串 ?after= 是假值，会被当成 0，而它本该是不合法的游标
    raw = last_event_id if last_event_id is not None else after if after is not None else "0"
    # 用 fullmatch 和 [0-9]：re.match("^\\d+$") 会放过末尾的 \n，
    # \d 还会匹配「٣」这类其他文字的数字，int() 本身又接受 " 3"、"+3"、"3_0"。
    # 位数很多时 int() 会因超过位数上限（默认 4300 位）抛 ValueError，
    # 所以先去掉前导零、比位数，再转换
    digits = raw.lstrip("0") or "0"
    too_long = len(digits) > len(str(run.last_seq))
    if DIGITS.fullmatch(raw) is None or too_long or int(digits) > run.last_seq:
        raise ApiError(
            400, "invalid_cursor", f"游标不合法：{raw[:40]}（当前最后序号 {run.last_seq}）"
        )
    cursor = int(digits)

    # 已经结束、也没有更多事件：返回 204，按 SSE 规范客户端收到后不再重连
    if is_terminal(run.status) and cursor == run.last_seq:
        return None
    return cursor


# endregion 续传游标
