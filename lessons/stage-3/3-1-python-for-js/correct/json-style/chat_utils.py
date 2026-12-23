"""另一种正确写法：设置只含 JSON 值，用 json 走一遍当深拷贝；用 match 和比较函数。"""

import json
from functools import cmp_to_key


def merge_settings(defaults, overrides):
    merged = json.loads(json.dumps(defaults))
    for key, value in json.loads(json.dumps(overrides)).items():
        match merged.get(key), value:
            case dict() as old, dict() as new:
                merged[key] = {**old, **new}
            case _:
                merged[key] = value
    return merged


def append_message(message, history=None):
    if history is None:
        return [message]
    history.insert(len(history), message)
    return history


def last_user_text(messages, fallback=None):
    index = len(messages) - 1
    while index >= 0:
        match messages[index]:
            case {"role": "user", "content": content}:
                return content
        index -= 1
    return fallback


def progress_percent(done, total):
    return 0 if total == 0 else (200 * done + total) // (2 * total)


def rank_tools(calls):
    counts = {}
    for call in calls:
        counts.setdefault(call["tool"], []).append(call)

    def compare(left, right):
        if left[1] != right[1]:
            return right[1] - left[1]
        return -1 if left[0] < right[0] else 1

    return sorted(((name, len(group)) for name, group in counts.items()), key=cmp_to_key(compare))
