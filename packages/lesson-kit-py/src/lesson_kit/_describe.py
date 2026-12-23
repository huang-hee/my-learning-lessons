"""把被测代码抛出的异常写成三段式说明：发生了什么、在哪一行、期望什么、实际是什么。"""

import ast
import asyncio
import inspect
import linecache
import re
import sys
import traceback
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from types import CodeType, FrameType, ModuleType, TracebackType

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


# Python 调用函数时参数和定义对不上的报错，名字在最前面：
# 「f() missing 1 required positional argument」「C.__init__() got an unexpected keyword argument」
# 「C.m() takes 2 positional arguments but 3 were given」「E() takes no arguments」
_MISMATCH = re.compile(
    r"^(?P<name>[\w.<>]+)\(\) (?:missing \d+ required|got an unexpected keyword argument"
    r"|got multiple values for argument|got some positional-only arguments|takes )"
)


@dataclass(frozen=True, slots=True)
class _Callee:
    kind: str  # 函数、协程函数、方法、类
    shown: str  # 说明里怎么称呼它：truncate_title、Meter.add、Meter
    signature: str  # 它现在接受的参数
    location: Location | None  # 定义所在的那一行


def _innermost_frame(error: BaseException) -> tuple[FrameType, int] | None:
    tb = error.__traceback__
    last = None
    while tb is not None:
        last = tb
        tb = tb.tb_next
    return (last.tb_frame, last.tb_lasti) if last is not None else None


def _call_source(frame: FrameType, lasti: int) -> str | None:
    """出错的那条指令对应的源码片段：参数对不上时就是那个调用表达式。"""
    positions = list(frame.f_code.co_positions())
    index = lasti // 2
    if not 0 <= index < len(positions):
        return None
    start, end, start_col, end_col = positions[index]
    if start is None or end is None or start_col is None or end_col is None:
        return None
    lines = [
        linecache.getline(frame.f_code.co_filename, number).encode()
        for number in range(start, end + 1)
    ]
    if not all(lines):
        return None
    # 列号按 UTF-8 字节数计，判题里的中文字符串要按字节切
    if start == end:
        piece = lines[0][start_col:end_col]
    else:
        piece = lines[0][start_col:] + b"".join(lines[1:-1]) + lines[-1][:end_col]
    try:
        return piece.decode()
    except UnicodeDecodeError:
        return None


def _resolve(node: ast.expr, frame: FrameType) -> object:
    """按调用表达式里被调用的部分（名字或 a.b.c）从出错的那一帧取出对象；不执行任何代码。"""
    if isinstance(node, ast.Name):
        for scope in (frame.f_locals, frame.f_globals, frame.f_builtins):
            if node.id in scope:
                return scope[node.id]
        raise LookupError(node.id)
    if isinstance(node, ast.Attribute):
        owner = _resolve(node.value, frame)
        try:
            return inspect.getattr_static(owner, node.attr)
        except AttributeError as error:
            raise LookupError(node.attr) from error
    raise LookupError(ast.dump(node))


def _module_file(obj: object) -> Path | None:
    module = sys.modules.get(getattr(obj, "__module__", "") or "")
    file = getattr(module, "__file__", None)
    return Path(file) if file else None


def _definition_line(path: Path, first: int, keywords: tuple[str, ...]) -> Location | None:
    """从 first 行（可能是装饰器）往下找到 def / class 那一行。"""
    for number in range(first, first + 20):
        code = linecache.getline(str(path), number).strip()
        if not code:
            continue
        if code.startswith(keywords):
            return Location(path, number, code)
    return None


def code_location(code: CodeType, target: Path | None) -> Location | None:
    """函数在学习者代码里定义的那一行；不是学习者写的返回 None。"""
    path = Path(code.co_filename)
    if target is None or not _inside(path, target):
        return None
    return _definition_line(path, code.co_firstlineno, ("def ", "async def "))


def _describe_callee(obj: object, name: str, target: Path) -> _Callee | None:
    """被调用的对象是学习者代码里定义的、名字和报错里的对得上时，说明它现在接受哪些参数。"""
    obj = getattr(obj, "__func__", obj)  # 绑定方法、classmethod、staticmethod
    last = name.rsplit(".", 1)[-1]
    if inspect.isclass(obj):
        file = _module_file(obj)
        constructor = name.endswith(".__init__")
        owner = name.rsplit(".", 2)[-2] if constructor else last
        if file is None or not _inside(file, target) or owner != obj.__name__:
            return None
        try:
            signature = inspect.signature(obj).replace(return_annotation=inspect.Signature.empty)
        except (TypeError, ValueError):
            return None
        init = obj.__dict__.get("__init__")
        code = getattr(init, "__code__", None)
        location = None
        if code is not None and _inside(Path(code.co_filename), target):
            location = _definition_line(Path(code.co_filename), code.co_firstlineno, ("def ",))
        if location is None:
            try:
                first = inspect.getsourcelines(obj)[1]
            except (OSError, TypeError):
                first = 0
            if first:
                location = _definition_line(file, first, ("class ",))
        return _Callee("类", obj.__qualname__, f"{obj.__name__}{signature}", location)
    code = getattr(obj, "__code__", None)
    if code is None or not callable(obj) or getattr(obj, "__name__", None) != last:
        return None
    path = Path(code.co_filename)
    if not _inside(path, target):
        return None
    try:
        signature = inspect.signature(obj, follow_wrapped=False)
    except (TypeError, ValueError):
        return None
    if code.co_name != last and hasattr(obj, "__wrapped__"):
        # functools.wraps 把原函数的名字抄了过来。报错里写的是原函数，参数对不上的是包装函数
        location = _definition_line(path, code.co_firstlineno, ("def ", "async def "))
        return _Callee("包装函数", code.co_name, f"{code.co_name}{signature}", location)
    qualname: str = getattr(obj, "__qualname__", last)
    owners = qualname.split(".")[:-1]
    method = bool(owners) and owners[-1] != "<locals>"
    if inspect.iscoroutinefunction(obj):
        kind = "协程函数"
    elif method:
        kind = "方法"
    else:
        kind = "函数"
    shown = qualname if method else last
    location = _definition_line(path, code.co_firstlineno, ("def ", "async def "))
    return _Callee(kind, shown, f"{shown}{signature}", location)


def _find_by_name(name: str, target: Path) -> object:
    """从学习者已经导入的模块里按报错里的名字（如 Meter.__init__、Meter.add）找对象。"""
    parts = name.split(".")
    if "<locals>" in parts:
        raise LookupError(name)
    if parts[-1] == "__init__":
        parts = parts[:-1]
    for module in list(sys.modules.values()):
        file = getattr(module, "__file__", None)
        if not file or not _inside(Path(file), target):
            continue
        obj: object = module
        try:
            for part in parts:
                obj = inspect.getattr_static(obj, part)
        except AttributeError:
            continue
        return obj
    raise LookupError(name)


def _how_called(source: str | None, call: ast.Call | None) -> str:
    if source is None or call is None:
        return "判题按要求里的签名传参"
    if "\n" in source.strip():
        source = ast.unparse(call)  # 跨行的调用写成一行，不打乱三段式
    if any(isinstance(arg, ast.Starred) for arg in call.args) or any(
        keyword.arg is None for keyword in call.keywords
    ):
        return f"判题这样调用：{short(source, 120)}"
    parts = []
    if call.args:
        parts.append(f"{len(call.args)} 个位置参数")
    if call.keywords:
        parts.append("关键字参数 " + "、".join(str(keyword.arg) for keyword in call.keywords))
    passed = "，".join(parts) if parts else "没有传参数"
    return f"判题这样调用：{short(source, 120)}（{passed}）"


def call_mismatch(error: BaseException, target: Path | None) -> str | None:
    """判题调用学习者的函数、方法或类时参数对不上（定义的参数和要求的签名不一致）的说明。

    报错的那一帧不在学习者代码里（是判题在调用），报错文字是参数对不上，
    被调用的对象又确实是学习者代码里定义的，才这样说明；否则返回 None。
    """
    if target is None or not isinstance(error, TypeError) or learner_location(error, target):
        return None
    matched = _MISMATCH.match(str(error))
    innermost = _innermost_frame(error)
    if matched is None or innermost is None:
        return None
    name = matched.group("name")
    frame, lasti = innermost
    source = _call_source(frame, lasti)
    call: ast.Call | None = None
    callee: _Callee | None = None
    if source is not None:
        try:
            node = ast.parse(source.strip(), mode="eval").body
        except SyntaxError:
            node = None
        if isinstance(node, ast.Call):
            call = node
            try:
                callee = _describe_callee(_resolve(node.func, frame), name, target)
            except LookupError:
                callee = None
    if callee is None:
        # 出错的那一行调用的不是它（如判题工具里转手调用的 call()），这一行对学习者没有意义
        source, call = None, None
        try:
            callee = _describe_callee(_find_by_name(name, target), name, target)
        except LookupError:
            return None
        if callee is None:
            return None
    where = f"\n位置：{callee.location}" if callee.location else ""
    if callee.kind == "包装函数":
        return explain(
            f"被装饰的函数在调用时参数对不上：你的包装函数接不住传给它的参数。"
            f"{_how_called(source, call)}；你的包装函数现在是 {short(callee.signature, 160)}"
            + where,
            expected="包装函数写成 def wrapper(*args, **kwargs)，原样传给 func",
            actual=f"抛出了 {headline(error)}",
        )
    return explain(
        f"判题调用你写的{callee.kind} {callee.shown} 时参数对不上。{_how_called(source, call)}；"
        f"你的 {callee.shown} 现在接受 {short(callee.signature, 160)}" + where,
        expected=f"按要求里的签名定义 {callee.shown} 的参数（名字、个数、位置参数还是关键字参数）",
        actual=f"抛出了 {headline(error)}",
    )


def decorator_mistake(error: BaseException, target: Path | None) -> str | None:
    """装饰器少写一层 return，或者 @wraps 后面漏了 (func)：装饰完得到的东西没法调用。

    出错的那一帧在判题代码里，学习者的代码早就运行完了，不说清楚就找不到要改哪里。
    """
    if target is None or not isinstance(error, TypeError | AttributeError):
        return None
    innermost = _innermost_frame(error)
    if innermost is None or learner_location(error, target):
        return None
    frame, lasti = innermost
    if frame.f_code.co_name == "update_wrapper" or str(error).startswith("update_wrapper()"):
        return explain(
            "装饰完得到的不是你的包装函数，而是 functools.wraps 的半成品：@wraps 后面漏了 (func)",
            expected="@functools.wraps(func) 写在包装函数上面",
            actual=f"抛出了 {headline(error)}",
        )
    if str(error) != "'NoneType' object is not callable":
        return None
    source = _call_source(frame, lasti)
    try:
        node = ast.parse(source.strip(), mode="eval").body if source is not None else None
    except SyntaxError:
        node = None
    called = f" {short(ast.unparse(node.func), 60)}" if isinstance(node, ast.Call) else ""
    return explain(
        f"判题要调用你的代码返回的函数{called}，得到的却是 None：外层函数忘了 return 里面那一层。"
        "装饰器要 return wrapper，带参数的装饰器还要再 return decorate",
        expected="返回一个可以调用的函数",
        actual="返回了 None",
    )


def describe_interrupt(error: KeyboardInterrupt, target: Path | None) -> str:
    """用例里冒出了没人接住的 KeyboardInterrupt。不是使用者按的 Ctrl+C，由调用方保证。"""
    location = learner_location(error, target)
    where = f"\n位置：{location}" if location else ""
    frames = traceback.extract_tb(error.__traceback__)
    if any(frame.filename.replace("\\", "/").endswith("asyncio/events.py") for frame in frames):
        note = (
            "KeyboardInterrupt（按 Ctrl+C 时的异常）中断了整个事件循环，没有沿着调用一层层抛出来。"
            "用 asyncio.gather、create_task 或 TaskGroup 把调用放进另外的任务时会这样；"
            "在当前任务里逐个 await，它才会原样抛给调用的一方"
        )
    else:
        note = "KeyboardInterrupt（按 Ctrl+C 时的异常）没有人接住，用例没能跑完"
    return explain(
        note + where,
        expected="异常抛给调用的一方，用例跑完",
        actual="用例被 KeyboardInterrupt 中断",
    )


# 标准库、HTTPX、Playwright 等各有自己的超时异常，名字都是这个样子。没有共同的父类，只能看名字
_TIMEOUT_NAME = re.compile(r"^(?:Read|Connect|Write|Pool)?Timeout(?:Error|Exception|Expired)?$")


def _timeout_in(error: BaseException) -> BaseException | None:
    """error 是等待超时，或者是只装着一个超时的异常组时，返回那个超时。"""
    while isinstance(error, BaseExceptionGroup) and len(error.exceptions) == 1:
        error = error.exceptions[0]
    named = any(_TIMEOUT_NAME.match(kind.__name__) for kind in type(error).__mro__)
    return error if named else None


def _waited(error: BaseException) -> float | None:
    """等了多久才超时：HTTPX 记在请求里，subprocess 记在异常上，wait_for 是它的参数。"""
    limits = getattr(getattr(error, "_request", None), "extensions", {}).get("timeout", {})
    phase = type(error).__name__.removesuffix("Timeout").lower()
    found = limits.get(phase, getattr(error, "timeout", None))
    tb = error.__traceback__
    while found is None and tb is not None:
        if tb.tb_frame.f_code.co_name == "wait_for":
            found = tb.tb_frame.f_locals.get("timeout")
        tb = tb.tb_next
    return float(found) if isinstance(found, int | float) else None


def _awaited(error: BaseException) -> str:
    """在等什么：HTTPX 的异常里有请求，其他的不知道。"""
    request = getattr(error, "_request", None)
    if request is None:
        return "你的代码给出结果"
    return f" {request.method} {request.url.path} 的响应"


def describe_timeout(
    error: BaseException,
    target: Path | None,
    *,
    what: str | None = None,
    waited: float | None = None,
) -> str | None:
    """判题等学习者的代码等到了超时。超时是在学习者的代码里抛出的，不归这里说明，返回 None。"""
    found = _timeout_in(error)
    if found is None or learner_location(found, target) is not None:
        return None
    seconds = waited if waited is not None else _waited(found)
    time_spent = "等到超时也" if seconds is None else f"等了 {round(seconds, 1):g} 秒"
    note = f"判题{time_spent}没有等到{what or _awaited(found)}"
    if what is None:
        note += "：你的代码可能卡住了，或者要等全部做完才给出第一个结果"
    return explain(
        note,
        expected="在限时内等到",
        actual=f"一直没有等到（{headline(found)}）",
    )


def describe(error: BaseException, target: Path | None) -> str:
    """用例里抛出了没预料到的异常（不是断言失败）时的说明。"""
    mismatch = call_mismatch(error, target) or decorator_mistake(error, target)
    if mismatch is not None:
        return mismatch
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

    timeout = describe_timeout(error, target)
    if timeout is not None:
        return timeout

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
