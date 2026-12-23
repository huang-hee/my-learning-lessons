"""另一种正确写法：自己写递归复制，函数放在类里再导出，百分比用 Fraction 精确算。"""

import math
from fractions import Fraction


def clone(value):
    if isinstance(value, dict):
        return {key: clone(item) for key, item in value.items()}
    if isinstance(value, list):
        return [clone(item) for item in value]
    return value


class ChatUtils:
    @staticmethod
    def merge_settings(defaults, overrides):
        merged = clone(defaults)
        for key, value in clone(overrides).items():
            current = merged.get(key)
            both = isinstance(current, dict) and isinstance(value, dict)
            merged[key] = {**current, **value} if both else value
        return merged

    @staticmethod
    def append_message(message, history=None):
        if history is None:
            history = list()
        history.append(message)
        return history

    @staticmethod
    def last_user_text(messages, fallback=None):
        texts = [m["content"] for m in messages if m.get("role") == "user"]
        return texts[-1] if texts else fallback

    @staticmethod
    def progress_percent(done, total):
        if total == 0:
            return 0
        return math.floor(Fraction(done * 100, total) + Fraction(1, 2))

    @staticmethod
    def rank_tools(calls):
        names = [call["tool"] for call in calls]
        pairs = [(-names.count(name), name) for name in set(names)]
        pairs.sort()
        return [(name, -count) for count, name in pairs]


merge_settings = ChatUtils.merge_settings
append_message = ChatUtils.append_message
last_user_text = ChatUtils.last_user_text
progress_percent = ChatUtils.progress_percent
rank_tools = ChatUtils.rank_tools

if __name__ == "__main__":
    print(progress_percent(1, 8))
