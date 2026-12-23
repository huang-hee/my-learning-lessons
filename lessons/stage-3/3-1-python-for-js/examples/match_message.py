"""用 match 按消息的类型分支。运行：uv run python examples/match_message.py"""


# region match
def describe(event: dict[str, object]) -> str:
    match event:
        case {"type": "text", "text": ""}:
            return "空文本"
        case {"type": "text", "text": str(text)}:  # 是字符串才匹配，顺便取名为 text
            return f"文本：{text}"
        case {"type": "tool_call", "name": name, "args": {"city": city}}:
            return f"调用 {name}，城市是 {city}"
        case {"type": "tool_call", "name": name}:
            return f"调用 {name}"
        case {"type": "done" | "stopped" as kind}:
            return f"结束：{kind}"
        case _:
            return "不认识的消息"


events: list[dict[str, object]] = [
    {"type": "text", "text": "你好", "seq": 1},  # 多出来的键不影响匹配
    {"type": "text", "text": ""},
    {"type": "tool_call", "name": "weather", "args": {"city": "杭州", "unit": "C"}},
    {"type": "tool_call", "name": "now", "args": {}},
    {"type": "stopped"},
    {"type": "text", "text": 42},
]
for event in events:
    print(describe(event))
# endregion match

# region capture
STOPPED = "stopped"
source = """
match kind:
    case STOPPED:
        print("停止")
    case _:
        print("别的")
"""
try:
    compile(source, "demo.py", "exec")
except SyntaxError as error:
    print("SyntaxError：", error.msg)

kind = "done"
match kind:
    case STOPPED:  # 单独一个名字不是比较，而是把值取名为 STOPPED，什么都能匹配
        print("匹配上了，STOPPED 变成了", repr(STOPPED))
# endregion capture
