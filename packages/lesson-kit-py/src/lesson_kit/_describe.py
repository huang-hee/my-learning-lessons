"""把被测代码抛出的异常写成三段式说明：发生了什么、在哪一行、期望什么、实际是什么。"""

import asyncio
import linecache
import sys
import traceback
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from types import FrameType, ModuleType, TracebackType

from lesson_kit._errors import explain
from lesson_kit._repo import shown_path

# 常见异常的中文解释，按类型的继承顺序查找，子类优先
_HINTS: dict[type[BaseException], str] = {
    NameError: "用到了没有定义的名字：拼写错了，或者忘了 import",
    UnboundLocalError: (
        "函数里给这个名字赋过值，它就成了局部变量，赋值之前不能读；要改外层的变量用 nonlocal"
    ),
    AttributeError: "对象上没有这个属性或方法",
    TypeError: "类型不对，或者参数的个数、名字和定义对不上",
    ValueError: "值不符合要求",
    KeyError: "字典里没有这个键",
    IndexError: "下标超出了范围",
    ZeroDivisionError: "除数是 0",
    RecursionError: "递归太深，可能没有结束条件",
    ImportError: "导入失败",
    ModuleNotFoundError: "找不到要导入的模块",
    StopIteration: "迭代器已经没有元素了",
    NotImplementedError: "这部分还没有实现",
    TimeoutError: "等待超时",
    FileNotFoundError: "文件不存在",
    UnicodeError: "文字和字节之间按这种编码转换不了",
    AssertionError: "你的代码里的 assert 没有通过",
    asyncio.CancelledError: "任务被取消了",
    RuntimeError: "运行时出错",
    OSError: "文件、网络或系统调用出错",
}

_MAX_TEXT = 300


def short(text: str, limit: int = _MAX_TEXT) -> str:
    """说明里的一段文字太长时截断，判题输出不被一大段内容淹没。"""
    text = text.strip()
    return text if len(text) <= limit else f"{text[:limit]}…（共 {len(text)} 个字符）"


def hint(error: BaseException) -> str | None:
    for kind in type(error).__mro__:
        if kind in _HINTS:
            return _HINTS[kind]
    return None


def headline(error: BaseException) -> str:
    """「类型: 原文」，原文是 Python 给的英文，放在「实际」里。"""
    text = str(error)
    if isinstance(error, SyntaxError):
        text = error.msg
    return short(f"{type(error).__name__}: {text}" if text else type(error).__name__)


@dataclass(frozen=True, slots=True)
class Location:
    path: Path
    line: int
    code: str

    def __str__(self) -> str:
        where = f"{shown_path(self.path)} 第 {self.line} 行"
        return f"{where}：{short(self.code, 120)}" if self.code else where


def _inside(path: Path, directory: Path) -> bool:
    try:
        return path.resolve().is_relative_to(directory)
    except OSError:
        return False


def learner_location(error: BaseException, target: Path | None) -> Location | None:
    """学习者代码里离出错点最近的一行；语法错误取出错的那一行。"""
    if target is None:
        return None
    if isinstance(error, SyntaxError) and error.filename and error.lineno:
        path = Path(error.filename)
        if _inside(path, target):
            code = (error.text or linecache.getline(error.filename, error.lineno)).strip()
            return Location(path, error.lineno, code)
    frames = traceback.extract_tb(error.__traceback__)
    for frame in reversed(frames):
        if frame.lineno is not None and _inside(Path(frame.filename), target):
            return Location(Path(frame.filename), frame.lineno, (frame.line or "").strip())
    return None


def innermost_location(frames: Iterable[FrameType], target: Path | None) -> Location | None:
    """一串帧（从外到内）里，最内层落在学习者代码里的那一帧：代码卡在哪一行。"""
    if target is None:
        return None
    found = None
    for frame in frames:
        path = Path(frame.f_code.co_filename)
        if _inside(path, target):
            line = frame.f_lineno or 0
            found = Location(path, line, linecache.getline(str(path), line).strip())
    return found


def thread_location(thread_id: int | None, target: Path | None) -> Location | None:
    """另一个线程现在卡在学习者代码的哪一行。"""
    frame = sys._current_frames().get(thread_id) if thread_id is not None else None
    frames: list[FrameType] = []
    while frame is not None:
        frames.append(frame)
        frame = frame.f_back
    return innermost_location(reversed(frames), target)


def missing_name(error: BaseException, target: Path | None) -> tuple[ModuleType, str] | None:
    """判题从学习者的模块里取一个名字，模块里没有：返回模块和名字。"""
    if target is None or not isinstance(error, AttributeError):
        return None
    module = getattr(error, "obj", None)
    name = getattr(error, "name", None)
    file = getattr(module, "__file__", None)
    if isinstance(module, ModuleType) and isinstance(name, str) and file:
        if _inside(Path(file), target):
            return module, name
    return None


def raised_in(error: BaseException, target: Path | None) -> bool:
    """异常最内层的那一帧在学习者代码里：学习者自己 raise 的，或是他的代码直接出错。"""
    if target is None:
        return False
    tb: TracebackType | None = error.__traceback__
    last = None
    while tb is not None:
        last = tb
        tb = tb.tb_next
    return last is not None and _inside(Path(last.tb_frame.f_code.co_filename), target)


def describe(error: BaseException, target: Path | None) -> str:
    """用例里抛出了没预料到的异常（不是断言失败）时的说明。"""
    found = missing_name(error, target)
    if found is not None:
        module, name = found
        file = shown_path(Path(str(module.__file__)))
        return explain(
            f"在 {file} 里没找到 {name}：名字拼错了，或者还没写",
            expected=f"{file} 里定义了 {name}",
            actual=f"没有 {name}",
        )

    if isinstance(error, SystemExit):
        location = learner_location(error, target)
        where = f"\n位置：{location}" if location else ""
        return explain(
            "你的代码调用了 sys.exit，判题进程不能被结束：函数里用 return 返回结果，出错时抛出异常"
            + where,
            expected="函数正常返回",
            actual=f"调用了 sys.exit({error.code!r})",
        )

    location = learner_location(error, target)
    explanation = hint(error)
    reason = f"（{explanation}）" if explanation else ""
    if location is not None:
        note = f"你的代码抛出了 {type(error).__name__}{reason}，用例没能跑完\n位置：{location}"
    else:
        # 异常不是在学习者代码里抛出的，按类型给的解释多半对不上，不给
        note = (
            f"判题处理你的代码给出的结果时出错了：{type(error).__name__}。"
            "出错的地方不在你的代码里，常见原因是返回值的类型或结构和要求不一致"
        )
    return explain(
        note,
        expected="正常运行完，或抛出要求里写明的异常",
        actual=f"抛出了 {headline(error)}",
    )
