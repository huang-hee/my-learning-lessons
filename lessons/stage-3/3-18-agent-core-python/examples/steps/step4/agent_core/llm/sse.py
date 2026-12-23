import codecs
import re
from collections.abc import AsyncGenerator, AsyncIterable

LINE_END = re.compile(r"\r\n|\r|\n")

MAX_EVENT_BYTES = 1024 * 1024
"""单个事件的上限：流没有总长度，不设上限的话，一条不换行的数据就能占满内存。"""


class EventTooLargeError(Exception):
    pass


# region 读取 SSE
async def read_sse_data(chunks: AsyncIterable[bytes]) -> AsyncGenerator[str, None]:
    """把响应体切成一条条 SSE 消息，逐条产出 data 字段的内容。

    网络分片可以切在任意位置（一行的中间、一个汉字的中间），所以先攒成完整的行再解析；
    增量解码器会保留被切断的多字节字符，等下一块到了再拼上。

    不用 httpx 的 aiter_lines()：它按 str.splitlines() 的规则分行，
    除了 \\r、\\n 还会在 \\u2028、\\x1c 这类字符处断开，而这些字符可以原样出现在 JSON 字符串里。
    SSE 规定只有 \\r\\n、\\r、\\n 三种行结束符。
    """
    decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
    buffer = ""
    data_lines: list[str] = []
    async for chunk in chunks:
        buffer += decoder.decode(chunk)
        lines, buffer = split_lines(buffer, stream_ended=False)
        for data in dispatch(lines, data_lines):
            yield data
        # 还没结束的事件：已经攒下的 data 行，加上还没读到行尾的部分
        check_size([*data_lines, buffer])
    lines, _ = split_lines(buffer + decoder.decode(b"", final=True), stream_ended=True)
    for data in dispatch(lines, data_lines):
        yield data


def dispatch(lines: list[str], data_lines: list[str]) -> list[str]:
    """处理一批完整的行，返回其中结束了的消息的 data；没结束的 data 行留在 data_lines 里。"""
    messages: list[str] = []
    for line in lines:
        # 空行表示一条消息结束
        if line == "":
            if data_lines:
                check_size(data_lines)
                messages.append("\n".join(data_lines))
            data_lines.clear()
        elif line.startswith("data:"):
            value = line[5:]
            data_lines.append(value[1:] if value.startswith(" ") else value)
        # 其他字段（event、id、retry）和注释行在这里用不到，直接忽略
    return messages


def check_size(parts: list[str]) -> None:
    if sum(len(part.encode()) for part in parts) > MAX_EVENT_BYTES:
        raise EventTooLargeError("模型的单个事件过大")


def split_lines(buffer: str, *, stream_ended: bool) -> tuple[list[str], str]:
    """取出缓冲区里的完整行，返回 (完整的行, 剩下的部分)。

    缓冲区以 \\r 结尾时，下一块可能以 \\n 开头，两者合起来才是一个 \\r\\n，所以先留着等下一块；
    流已经结束时，就把它当作行结束符。
    """
    lines: list[str] = []
    start = 0
    for match in LINE_END.finditer(buffer):
        if match.group() == "\r" and match.end() == len(buffer) and not stream_ended:
            break
        lines.append(buffer[start : match.start()])
        start = match.end()
    return lines, buffer[start:]


# endregion 读取 SSE
