"""另一种正确写法：全用循环和 if，不用推导式、divmod 和元组 key，另外多带一个辅助函数。"""

from copy import deepcopy


def merge_settings(defaults, overrides):
    result = {}
    for key in defaults:
        result[key] = deepcopy(defaults[key])
    for key in overrides:
        value = deepcopy(overrides[key])
        if key in result and type(result[key]) is dict and type(value) is dict:
            for name in value:
                result[key][name] = value[name]
        else:
            result[key] = value
    return result


def append_message(message, history=None):
    messages = [] if history is None else history
    messages.append(message)
    return messages


def last_user_text(messages, fallback=None):
    found = None
    for message in messages:
        if "role" in message and message["role"] == "user":
            found = message
    if found is None:
        return fallback
    return found["content"]


def percent_floor(done, total):
    return done * 100 // total


def progress_percent(done, total):
    if not total:
        return 0
    floor = percent_floor(done, total)
    rest = done * 100 - floor * total
    if rest * 2 >= total:
        floor += 1
    return floor


def rank_tools(calls):
    counts = {}
    for call in calls:
        tool = call["tool"]
        if tool in counts:
            counts[tool] += 1
        else:
            counts[tool] = 1
    names = list(counts)
    names.sort()
    names.sort(key=counts.get, reverse=True)
    return [(name, counts[name]) for name in names]
