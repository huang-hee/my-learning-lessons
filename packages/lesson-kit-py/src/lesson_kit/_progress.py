"""边跑边记下每条用例的结果，判题超时被强制结束时，已经有的结果从这里读。

格式见 packages/lesson-cli/src/progress/write.ts：每行一个 JSON 事件。
"""

import json
import os
import time

_ENV = "MLL_JUDGE_PROGRESS"
_path: str | None = None


def start() -> None:
    """路径从环境里取出来就删掉：用例自己启动的程序不要接着写同一个文件。"""
    global _path
    _path = os.environ.pop(_ENV, None)


def write(kind: str, **fields: object) -> None:
    if not _path:
        return
    try:
        with open(_path, "a", encoding="utf-8") as file:
            file.write(json.dumps({"type": kind, **fields}, ensure_ascii=False) + "\n")
    except OSError:
        # 记录只在超时时有用，写不进去不影响判题
        pass


def started(name: str) -> None:
    write("start", name=name, at=round(time.time() * 1000))
