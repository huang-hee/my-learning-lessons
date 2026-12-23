"""手写版：文件里只有通知本身，进行到哪一步从字段推出来，幂等键用文件名。"""

import json
from pathlib import Path

from notice import Decision, Notice, Read, Send, new_notice, notice_text


def start_notice(path: Path, topic: str, read: Read) -> Notice:
    notice = new_notice(topic)
    notice["policy"] = read(topic)
    path.write_text(json.dumps(notice), encoding="utf-8")
    return notice


def resume_notice(path: Path, decision: Decision, send: Send) -> Notice:
    notice: Notice = json.loads(path.read_text(encoding="utf-8"))
    if notice["decision"] is None:
        notice["decision"] = decision
        path.write_text(json.dumps(notice), encoding="utf-8")
    if notice["decision"] == "approve" and notice["receipt"] is None:
        notice["receipt"] = send(notice_text(notice), path.name)
        path.write_text(json.dumps(notice), encoding="utf-8")
    return notice
