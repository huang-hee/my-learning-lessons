"""「常见错误」里的几种写法，逐个复现。运行：uv run python examples/mistakes.py"""

from typing import Any


# region shared-default
def append_message(message: str, history: list[str] = []) -> list[str]:
    history.append(message)
    return history


append_message("会话 A：你好")
print("① 会话 B 的历史：", append_message("会话 B：你好"))
# endregion shared-default


# region empty-list
def append_to(message: str, history: list[str] | None = None) -> list[str]:
    history = history or []
    history.append(message)
    return history


mine: list[str] = []
append_to("你好", mine)
print("② 调用方手里的列表：", mine)
# endregion empty-list


# region shallow-copy
def merge(defaults: dict[str, Any], overrides: dict[str, Any]) -> dict[str, Any]:
    merged = {**defaults}
    merged["tools"].update(overrides.get("tools", {}))
    return merged


defaults = {"model": "small", "tools": {"code": False}}
merge(defaults, {"tools": {"code": True}})  # 会话 A 打开了代码工具
print("③ 默认设置变成了：", defaults)
# endregion shallow-copy


# region empty-text
def last_text(messages: list[dict[str, str]]) -> str:
    return messages[-1]["content"] or "（没有消息）"


print("④ 页面上显示：", last_text([{"role": "user", "content": ""}]))
# endregion empty-text

# region missing-key
messages = [{"type": "tool_result", "content": "42"}, {"role": "user", "content": "你好"}]
try:
    print([m["content"] for m in messages if m["role"] == "user"])
except KeyError as error:
    print("⑤ KeyError:", error)
# endregion missing-key


# region sort-none
def rank(counts: dict[str, int]) -> list[tuple[str, int]]:
    items = list(counts.items())
    return items.sort(key=lambda item: item[1], reverse=True)


counts = {"fetch": 2, "calc": 2, "search": 3}
print("⑥ rank 返回：", rank(counts))
by_both = sorted(counts.items(), key=lambda item: (item[1], item[0]), reverse=True)
print("⑥ 名字也倒过来了：", by_both)
# endregion sort-none

# region half
print("⑦ 12.5% 和 57.5%：", round(1 / 8 * 100), round(23 / 40 * 100))
# endregion half
