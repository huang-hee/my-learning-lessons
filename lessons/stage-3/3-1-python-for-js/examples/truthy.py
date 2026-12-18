"""哪些值是假值；or 和 JS 的 ?? 不一样。运行：uv run python examples/truthy.py"""

# region table
values = [0, 0.0, "", "0", " ", [], {}, (), None, False, float("nan")]
for value in values:
    print(f"{value!r:>6} → {bool(value)}")
# endregion table

# region or
content = ""  # 用户真的发了一条空消息
print("content or '（没有消息）'          →", repr(content or "（没有消息）"))
print("content is None 时才换成默认值 →", repr(content if content is not None else "（没有消息）"))
# endregion or

# region missing
message = {"type": "tool_result", "content": "42"}
print("message.get('role')：", message.get("role"))
print("message.get('role', 'tool')：", message.get("role", "tool"))
try:
    message["role"]
except KeyError as error:
    print("message['role']：KeyError", error)
# endregion missing
