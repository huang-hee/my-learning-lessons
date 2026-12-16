from dataclasses import dataclass, field


@dataclass(slots=True)
class ModelToolCall:
    id: str = ""
    """模型给的 id，回传工具结果时要原样带上。"""
    name: str = ""
    arguments: str = ""
    """参数原文，拼接完整后才能解析。"""


@dataclass(frozen=True, slots=True)
class ModelReply:
    content: str
    tool_calls: list[ModelToolCall] = field(default_factory=list)


# region 拼接分片
class ReplyAccumulator:
    """把一个个流式分片拼成完整的回复。

    工具调用按 index 拼接：id 和 name 只保证出现在第一片，参数可能被切成任意多片，
    所以不能按 id 找调用，也不能假设每片都带 name。
    """

    def __init__(self) -> None:
        self._content = TextJoiner()
        self._tool_calls: dict[int, ModelToolCall] = {}

    def add(self, chunk: object) -> str:
        """处理一个分片，返回其中新增的文字（没有文字时为空字符串）。"""
        # choices 为空的分片（如最后的用量分片）不是错误，直接跳过
        delta = first_delta(chunk)
        if delta is None:
            return ""

        parts = delta.get("tool_calls")
        for part in parts if isinstance(parts, list) else []:
            # type(...) is int 而不是 isinstance：bool 是 int 的子类，true 会被当成下标 1
            if not isinstance(part, dict) or type(part.get("index")) is not int:
                continue
            call = self._tool_calls.setdefault(part["index"], ModelToolCall())
            fn = part.get("function")
            fn = fn if isinstance(fn, dict) else {}
            if isinstance(part.get("id"), str) and part["id"]:
                call.id = part["id"]
            if isinstance(fn.get("name"), str) and fn["name"]:
                call.name = repair_surrogates(fn["name"])
            if isinstance(fn.get("arguments"), str):
                call.arguments += repair_surrogates(fn["arguments"])

        content = delta.get("content")
        return self._content.add(content) if isinstance(content, str) else ""

    def result(self) -> ModelReply:
        calls = [self._tool_calls[index] for index in sorted(self._tool_calls)]
        return ModelReply(content=self._content.finish(), tool_calls=calls)


# endregion 拼接分片


def first_delta(chunk: object) -> dict[str, object] | None:
    if not isinstance(chunk, dict):
        return None
    choices = chunk.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        return None
    delta = choices[0].get("delta")
    return delta if isinstance(delta, dict) else None


class TextJoiner:
    """按到达顺序拼接文字，并处理代理对被拆到两片里的情况。

    JSON 可以用 \\ud83d\\ude00 这样的转义写一个表情，模型服务有时把这两半分在两个分片里。
    JavaScript 的字符串本来就是 UTF-16，两半拼起来自然还原；Python 的 str 是码点序列，
    两个半边拼在一起仍是两个落单的代理码点，写数据库、编码成 UTF-8 时都会报错。
    所以末尾落单的高位代理先留着，等下一片到了再一起还原。
    """

    def __init__(self) -> None:
        self._parts: list[str] = []
        self._pending = ""

    def add(self, text: str) -> str:
        text = self._pending + text
        self._pending = ""
        if text and "\ud800" <= text[-1] <= "\udbff":
            text, self._pending = text[:-1], text[-1]
        text = repair_surrogates(text)
        self._parts.append(text)
        return text

    def finish(self) -> str:
        if self._pending:
            self._parts.append(repair_surrogates(self._pending))
            self._pending = ""
        return "".join(self._parts)


def repair_surrogates(text: str) -> str:
    """把成对的代理码点合成一个字符，落单的换成 U+FFFD。没有代理码点时原样返回。"""
    if not any("\ud800" <= char <= "\udfff" for char in text):
        return text
    return text.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
