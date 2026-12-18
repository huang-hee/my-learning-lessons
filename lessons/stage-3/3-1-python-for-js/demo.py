"""3.1 示例：把五个工具函数放进一段 Agent 会话的流程里，和 JS 对照的结果逐个对照。

pnpm lesson demo 3.1 运行参考答案；加 --mine 运行 workspace 里自己的代码。
在课程目录里也可以直接指定代码目录：uv run python demo.py starter
"""

import functools
import importlib.util
import os
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType

LESSON_DIR = Path(__file__).resolve().parent


def target_dir() -> Path:
    if len(sys.argv) > 1:
        return (LESSON_DIR / sys.argv[1]).resolve()
    return Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()


def load(directory: Path) -> ModuleType:
    """按文件路径导入 chat_utils.py，不改 sys.path。"""
    spec = importlib.util.spec_from_file_location("chat_utils", directory / "chat_utils.py")
    if spec is None or spec.loader is None:
        raise SystemExit(f"没有找到 {directory / 'chat_utils.py'}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def show(label: str, call: Callable[[], object], expected: object, why: str) -> None:
    """运行一次调用，和 JS 对照的结果对照；抛出异常也不中断后面几幕。"""
    try:
        actual = call()
    except Exception as error:  # 示例要把每一幕都演示完，出错也接着往下走
        print(f"  {label}\n    ✗ 抛出了 {type(error).__name__}: {error}")
        return
    if actual == expected and type(actual) is type(expected):
        print(f"  {label}\n    ✓ {actual!r}，和 JS 对照一致")
    else:
        print(f"  {label}\n    ✗ {actual!r}，JS 对照是 {expected!r}：{why}")


def main() -> None:
    directory = target_dir()
    repo = LESSON_DIR.parent.parent.parent
    shown = directory.relative_to(repo) if directory.is_relative_to(repo) else directory
    print(f"运行 {shown.as_posix()}/chat_utils.py\n")
    utils = load(directory)

    print("① 两个会话从同一份默认设置出发")
    defaults: dict[str, object] = {"model": "small", "tools": {"search": True, "code": False}}
    utils.merge_settings(defaults, {"tools": {"code": True}})  # 会话 A 打开了代码工具
    show(
        "会话 B 不改设置：merge_settings(defaults, {})",
        lambda: utils.merge_settings(defaults, {}),
        {"model": "small", "tools": {"search": True, "code": False}},
        "会话 A 的改动留在了 defaults 里",
    )

    print("\n② 连开两个新会话，都不传 history")
    utils.append_message({"role": "user", "content": "会话 A：你好"})
    show(
        "append_message({'role': 'user', 'content': '会话 B：你好'})",
        lambda: utils.append_message({"role": "user", "content": "会话 B：你好"}),
        [{"role": "user", "content": "会话 B：你好"}],
        "会话 B 里出现了会话 A 的消息",
    )

    print("\n③ 用户最后发的是一条空消息（只传了附件）")
    messages = [
        {"role": "user", "content": "帮我看看这份合同"},
        {"role": "assistant", "content": "请把合同发过来"},
        {"role": "user", "content": ""},
    ]
    show(
        "last_user_text(messages, '（没有消息）')",
        lambda: utils.last_user_text(messages, "（没有消息）"),
        "",
        "用户明明发了消息，却得到了「没有消息」",
    )

    print("\n④ 进度条：把完成比例换成整数百分比")
    cases = [(1, 8, 13), (5, 8, 63), (23, 40, 58), (29, 200, 15), (1, 201, 0), (1, 0, 0)]
    for done, total, expected in cases:
        show(
            f"progress_percent({done}, {total})",
            functools.partial(utils.progress_percent, done, total),
            expected,
            "后端算出的百分比和前端显示的不一样",
        )

    print("\n⑤ 工具调用排行")
    calls = [{"tool": name} for name in ["fetch", "search", "code", "search", "calc", "fetch"]]
    show(
        "rank_tools(fetch、search、code、search、calc、fetch)",
        lambda: utils.rank_tools(calls),
        [("fetch", 2), ("search", 2), ("calc", 1), ("code", 1)],
        "次数相同时没有按名字的码点顺序排",
    )


if __name__ == "__main__":
    main()
