"""3.5 示例：按名字调用、缓存结果，检查包装后的调用规则，再看两种调用结果。"""

import importlib
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from lesson_kit import run_python

LESSON = Path(__file__).resolve().parent
TARGET = Path(os.environ.get("LESSON_TARGET") or LESSON / "solution").resolve()


# region tools
def surround(text: str, /, *, left: str = "[") -> str:
    print(f"    surround 真正执行，收到 {text!r}")
    return f"{left}{text}]"


def count(text: str, /, *, scale: int = 1) -> int:
    return len(text) * scale


# endregion tools


def main() -> None:
    sys.path.insert(0, str(TARGET))
    try:
        module = importlib.import_module("registry")
    finally:
        sys.path.remove(str(TARGET))

    print("① 按名字调用两次，工具只执行一次")
    registry = module.ToolRegistry()
    tool = registry.registered("surround")(surround)
    print("   ", registry.call("surround", "cat"))
    print("   ", registry.call("surround", "cat"))
    print("   ", tool("cat", left="<"))

    print("\n② traced 保持运行时行为")
    wrapped = module.traced(count, lambda name: print(f"    调用了 {name}"))
    print("   ", wrapped("cat", scale=2))

    print("\n③ mypy 检查 traced 的合法调用与错参调用")
    with TemporaryDirectory(prefix="mll-3-5-demo-") as directory:
        path = Path(directory, "static_calls.py")
        path.write_text(
            "from registry import traced\n"
            "def count(text: str, /, *, scale: int = 1) -> int:\n"
            "    return len(text) * scale\n"
            "wrapped = traced(count, print)\n"
            "wrapped('cat', scale=2)\n"
            "wrapped('cat', scale='2')\n",
            encoding="utf-8",
        )
        result = run_python(
            ["-m", "mypy", "--config-file", str(LESSON / "pyproject.toml"), path.name],
            cwd=directory,
            env={"MYPYPATH": str(TARGET)},
            timeout=8,
        )
        print(result.stdout.strip() or result.stderr.strip())
        if result.returncode not in (0, 1):
            raise SystemExit(result.returncode)

    print("\n④ attempt 把结果放进返回值，describe 变成一句话")
    for name in ("surround", "nope"):
        outcome = registry.attempt(name, "cat")
        print("   ", outcome, "->", module.describe(outcome))


if __name__ == "__main__":
    main()
