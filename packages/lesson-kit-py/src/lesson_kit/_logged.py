"""记下被 logging 接住的异常。

处理器、格式器里抛出的异常会被 logging 接住，只往标准错误打印一段「--- Logging error ---」。
用例看到的只是「少了一条日志」，说明里要补上真正的原因。
"""

import logging
import re
import sys
from types import FrameType

from lesson_kit._describe import headline, innermost_location, learner_location
from lesson_kit._errors import explain
from lesson_kit._target import target_dir_or_none

_BLOCK = re.compile(
    r"^--- Logging error ---\n(.*?)^Call stack:\n.*?"
    r"^(?:Arguments: |Unable to print the message)[^\n]*\n?",
    re.DOTALL | re.MULTILINE,
)
_original = logging.Handler.handleError
# 同一个格式器每条日志都会错一次，原因相同的只记一次
_caught: dict[str, None] = {}


def _handle_error(handler: logging.Handler, record: logging.LogRecord) -> None:
    error = sys.exc_info()[1]
    if error is not None:
        target = target_dir_or_none()
        location = learner_location(error, target)
        if location is None:
            # 占位符和参数对不上时，异常在标准库里抛出，要指的是写日志的那一行
            frames: list[FrameType] = []
            frame: FrameType | None = sys._getframe()
            while frame is not None:
                frames.append(frame)
                frame = frame.f_back
            location = innermost_location(reversed(frames), target)
        if location is not None:
            _caught[f"{headline(error)}\n位置：{location}"] = None
    _original(handler, record)


def start() -> None:
    logging.Handler.handleError = _handle_error  # type: ignore[method-assign,assignment]


def stop() -> None:
    logging.Handler.handleError = _original  # type: ignore[method-assign]


def clear() -> None:
    _caught.clear()


def split(stderr: str) -> tuple[list[str], str]:
    """把子进程的标准错误分成「被 logging 接住的异常」的调用栈和其余的输出。"""
    return _BLOCK.findall(stderr), _BLOCK.sub("", stderr)


def add(text: str) -> None:
    _caught[text] = None


def caught() -> bool:
    return bool(_caught)


def explained(text: str | None) -> str:
    """在失败说明里补上被 logging 接住的第一个异常；text 是 None 时单独成一份说明。"""
    found = next(iter(_caught))
    if text is None:
        head, _, where = found.partition("\n")
        return explain(
            "写日志时出错，这条日志没有写出来：logging 会接住格式器、处理器里的异常，不往外抛"
            + (f"\n{where}" if where else ""),
            expected="日志正常写出",
            actual=f"抛出了 {head}",
        )
    note, separator, values = text.partition("\n期望：")
    return f"{note}\n写日志时还出了错，被 logging 接住了，先改这一处：{found}{separator}{values}"
