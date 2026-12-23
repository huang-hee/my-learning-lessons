"""手写版：把状态和进行到哪一步存进文件，重启后读出来接着做。"""

import json
import os
import uuid
from pathlib import Path
from typing import Literal, TypedDict

from notice import Decision, Notice, Read, Send, new_notice, notice_text


# region saved
class Saved(TypedDict):
    """文件里的内容。函数和连接存不下来，只存数据。"""

    key: str  # 幂等键。重启之后还是同一个
    step: Literal["waiting", "sending", "done"]
    notice: Notice


def save(path: Path, saved: Saved) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(saved, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, path)  # 整个替换，不会留下写了一半的文件


def load(path: Path) -> Saved:
    saved: Saved = json.loads(path.read_text(encoding="utf-8"))
    return saved


# endregion saved


# region start
def start_notice(path: Path, topic: str, read: Read) -> Notice:
    """查制度，存下来，停在等人批准。"""
    notice: Notice = {**new_notice(topic), "policy": read(topic)}
    save(path, {"key": uuid.uuid4().hex, "step": "waiting", "notice": notice})
    return notice


# endregion start


# region resume
def resume_notice(path: Path, decision: Decision, send: Send) -> Notice:
    """收到决定，或者重启之后接着做。已经做完的，再调用也不会重发。"""
    saved = load(path)
    notice = saved["notice"]
    if saved["step"] == "waiting":
        notice["decision"] = decision
        saved["step"] = "sending" if decision == "approve" else "done"
        save(path, saved)  # 先存下「要发」，再去发
    if saved["step"] == "sending":
        notice["receipt"] = send(notice_text(notice), saved["key"])
        saved["step"] = "done"
        save(path, saved)
    return notice


# endregion resume
