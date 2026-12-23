"""框架的两样代价：报错要翻过几层，默认会不会上报。只读开关，不联网，不请求模型。"""

import os
import traceback

import use_solution  # noqa: F401
from fixtures_local import scripted_model
from langsmith import tracing_context
from langsmith.utils import get_env_var, tracing_is_enabled
from manual import run_manual
from workflow import run_graph


# region frames
def broken_tool(code: str) -> str:
    raise KeyError(code)  # 工具的代码写错了


def frames(run) -> None:  # type: ignore[no-untyped-def]
    try:
        run("差旅住宿限额？", scripted_model, broken_tool)
    except KeyError as error:
        files = [frame.filename for frame in traceback.extract_tb(error.__traceback__)]
        outside = [name for name in files if "site-packages" in name or "/lib/python" in name]
        print(f"  调用栈 {len(files)} 层，其中框架和标准库 {len(outside)} 层")
        for note in getattr(error, "__notes__", []):
            print("  附注：" + note.split(" and id")[0])


# endregion frames


# region tracing
def tracing(value: str | None, switch: str = "LANGSMITH_TRACING") -> bool | str:
    for name in ("LANGSMITH_TRACING", "LANGCHAIN_TRACING"):
        os.environ.pop(name, None)
        os.environ.pop(f"{name}_V2", None)
    if value is not None:
        os.environ[switch] = value
    get_env_var.cache_clear()  # langsmith 会记住第一次读到的值
    return tracing_is_enabled()


# endregion tracing


def main() -> None:
    print("手写循环")
    frames(run_manual)
    print("框架")
    frames(run_graph)
    print("会不会上报")
    print(f"  没有设置环境变量：{tracing(None)}")
    print(f"  LANGSMITH_TRACING=true：{tracing('true')}")
    print(f"  LANGCHAIN_TRACING_V2=true：{tracing('true', 'LANGCHAIN_TRACING_V2')}")
    with tracing_context(enabled=False, parent=False):
        print(f"  同上，但在 tracing_context(enabled=False) 里：{tracing('true')}")
    tracing(None)


if __name__ == "__main__":
    main()
