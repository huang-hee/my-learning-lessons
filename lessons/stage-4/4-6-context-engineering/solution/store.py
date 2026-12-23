"""放工具结果原文的地方。正式项目用数据库或对象存储，读取时要核对它属于哪个用户。"""

import hashlib
import json

from tools import PAGE


# region store
class Store:
    def __init__(self) -> None:
        self.texts: dict[str, str] = {}

    def save(self, text: str) -> str:
        """存一段原文，返回编号。同样的原文总是得到同样的编号。"""
        saved = hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]
        self.texts[saved] = text
        return saved

    def read(self, saved: str, start: int = 0) -> str:
        """给 read_saved 用。一次只读一页，免得又把上下文塞满。"""
        text = self.texts[saved]
        page = {"text": text[start : start + PAGE], "start": start, "total": len(text)}
        return json.dumps(page, ensure_ascii=False)


def saved_in(content: str) -> str | None:
    """这条结果如果已经换成了编号，返回编号。"""
    try:
        value = json.loads(content)
    except ValueError:
        return None
    saved = value.get("saved") if isinstance(value, dict) else None
    return saved if isinstance(saved, str) else None


# endregion store
