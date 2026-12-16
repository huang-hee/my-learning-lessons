"""找到被测代码目录，导入学习者的模块；导入失败时给出三段式说明。"""

import importlib
import os
import sys
from pathlib import Path
from types import ModuleType

from lesson_kit._describe import Location, headline, hint, learner_location, short
from lesson_kit._errors import JudgeFailure, LessonKitError, explain
from lesson_kit._repo import shown_path
from lesson_kit._watchdog import Expired, interrupt_after

# 由判题插件在 pytest 启动时设置：课程目录（pyproject.toml 所在的目录）
_lesson_dir: Path | None = None
# 同一个模块导入失败过就不再重试：每条用例都等一遍导入超时会让判题拖很久
_failures: dict[tuple[Path, str], JudgeFailure] = {}

DEFAULT_IMPORT_TIMEOUT = 5.0


def set_lesson_dir(directory: Path | None) -> None:
    global _lesson_dir
    _lesson_dir = directory


def lesson_dir() -> Path:
    """课程目录：判题命令 pytest -c 指定的 pyproject.toml 所在的目录。"""
    if _lesson_dir is None:
        raise LessonKitError(
            explain(
                "lesson_dir、target_dir、import_target 只能在 pytest 判题里用",
                expected="在 pytest 里调用，且装了 lesson-kit（判题插件会自动加载）",
                actual="判题插件还没有启动",
            )
        )
    return _lesson_dir


def target_dir() -> Path:
    """被测代码目录：pnpm lesson test 通过环境变量 LESSON_TARGET 传入。

    直接运行 pytest 时是课程目录下的参考答案 solution。
    """
    given = os.environ.get("LESSON_TARGET")
    if given:
        return Path(given).resolve()
    return (lesson_dir() / "solution").resolve()


def target_dir_or_none() -> Path | None:
    try:
        return target_dir()
    except LessonKitError:
        return None


def _base_for(target: Path, top: str) -> Path | None:
    """模块放在哪个目录：src 布局时是 src，否则是被测代码目录本身。都没有这个模块时返回 None。"""
    for base in (target / "src", target):
        if (base / f"{top}.py").is_file() or (base / top / "__init__.py").is_file():
            return base
    return None


def _python_files(target: Path) -> str:
    names = sorted(path.name for path in target.glob("*.py"))
    if (target / "src").is_dir():
        names += sorted(f"src/{path.name}" for path in (target / "src").iterdir() if path.is_dir())
    return "、".join(names[:10]) or "没有 .py 文件"


def _from_base(module: ModuleType, base: Path) -> bool:
    file = getattr(module, "__file__", None)
    return file is not None and Path(file).resolve().is_relative_to(base)


def import_target(name: str, *, timeout: float = DEFAULT_IMPORT_TIMEOUT) -> ModuleType:
    """从被测代码目录导入模块，如 import_target("fetcher")、import_target("notes.cli")。

    - src 布局（被测代码目录/src/<包>）和平铺的模块都认得；学习者的模块之间可以互相导入。
    - 被测代码目录在导入时排在 sys.path 最前面，导入完移到最后：
      学习者文件里函数内部的延迟导入照样找得到，又不会让和标准库同名的学习者文件遮住判题要用的模块。
    - 导入失败（文件不存在、语法错误、模块顶层抛出异常、调用 sys.exit、超过 timeout 秒还没导入完）时
      抛出三段式说明，不给原生调用栈；同一个模块之后再导入直接给出同样的说明。
    """
    target = target_dir()
    top = name.split(".")[0]
    if not target.is_dir():
        raise JudgeFailure(
            explain(
                "找不到被测代码目录",
                expected=f"{shown_path(target)} 是一个目录",
                actual="目录不存在",
            )
        )
    base = _base_for(target, top)
    if base is None:
        raise JudgeFailure(
            explain(
                f"在 {shown_path(target)} 里没找到 {top}.py",
                expected=f"有 {top}.py（或 src/{top}/ 包）",
                actual=f"目录里有：{_python_files(target)}",
            )
        )
    key = (base, name)
    if key in _failures:
        raise _failures[key]

    loaded = sys.modules.get(top)
    if loaded is not None and not _from_base(loaded, base):
        raise LessonKitError(
            explain(
                f"要导入的 {top} 和已经加载的模块重名，导入不到被测代码里的 {top}",
                expected=f"{top} 来自 {shown_path(base)}",
                actual=f"已经加载的 {top} 来自 {getattr(loaded, '__file__', '内置模块')}",
            )
        )

    path = str(base)
    if path in sys.path:
        sys.path.remove(path)
    sys.path.insert(0, path)
    importlib.invalidate_caches()
    try:
        with interrupt_after(timeout):
            module = importlib.import_module(name)
    except KeyboardInterrupt:
        raise
    except BaseException as error:  # 学习者的模块顶层可能抛出任何异常，包括 SystemExit
        failure = JudgeFailure(_import_failure(name, base, error, timeout))
        _failures[key] = failure
        raise failure from None
    finally:
        sys.path.remove(path)
        sys.path.append(path)

    if not _from_base(module, base):
        raise LessonKitError(
            explain(
                f"导入的 {name} 不是被测代码里的文件",
                expected=f"来自 {shown_path(base)}",
                actual=f"来自 {getattr(module, '__file__', '内置模块')}",
            )
        )
    return module


def _import_failure(name: str, base: Path, error: BaseException, timeout: float) -> str:
    file = shown_path(base / f"{name.replace('.', '/')}.py")
    location = learner_location(error, base)
    where = f"\n位置：{location}" if location else ""

    if isinstance(error, Expired):
        return explain(
            f"导入 {file} 超过 {timeout:g} 秒还没结束：模块顶层有代码一直在运行"
            '（死循环、等输入、启动了服务）。要运行的代码放进 if __name__ == "__main__": 里'
            + where,
            expected=f"{timeout:g} 秒内导入完",
            actual="一直没有导入完",
        )
    if isinstance(error, SyntaxError):
        return _syntax_failure(file, error, location)
    if isinstance(error, ModuleNotFoundError) and error.name:
        missing = error.name
        return explain(
            f"{file} 导入 {missing} 失败：课程环境里没有装这个包，被测代码目录里也没有 {missing}.py"
            + where,
            expected=f"能导入 {missing}",
            actual=f"抛出了 {headline(error)}",
        )
    if isinstance(error, SystemExit):
        return explain(
            f"导入 {file} 时调用了 sys.exit：模块被导入时只应定义函数和类，"
            '要运行的代码放进 if __name__ == "__main__": 里' + where,
            expected="导入时不退出",
            actual=f"调用了 sys.exit({error.code!r})",
        )
    explanation = hint(error)
    reason = f"（{explanation}）" if explanation else ""
    return explain(
        f"导入 {file} 时，模块顶层的代码抛出了 {type(error).__name__}{reason}" + where,
        expected="导入时不出错",
        actual=f"抛出了 {headline(error)}",
    )


def _syntax_failure(file: str, error: SyntaxError, location: Location | None) -> str:
    kind = "缩进不对" if isinstance(error, IndentationError) else "语法错误"
    if location is None:
        return explain(
            f"{file} 有{kind}，Python 没法读懂这个文件",
            expected="代码能被 Python 解析",
            actual=f"{type(error).__name__}: {short(error.msg)}",
        )
    return explain(
        f"{shown_path(location.path)} 有{kind}，Python 没法读懂这个文件\n位置：{location}",
        expected="代码能被 Python 解析",
        actual=f"{type(error).__name__}: {short(error.msg)}",
    )
