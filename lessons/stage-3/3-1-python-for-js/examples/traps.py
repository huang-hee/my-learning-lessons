"""写法和 JS 一样、意思不一样的地方。运行：uv run python examples/traps.py"""

# region in
roles = ["user", "assistant"]
print("'user' in roles：", "user" in roles, "  0 in roles：", 0 in roles)
print("'role' in {'role': 'user'}：", "role" in {"role": "user"})
# endregion in

# region index
print("roles[-1]：", roles[-1], "  roles[1:99]：", roles[1:99])
try:
    print(roles[2])
except IndexError as error:
    print("roles[2]：IndexError", error)
# endregion index

# region types
count = 3
try:
    print("共 " + count + " 条")
except TypeError as error:
    print("'共 ' + 3：TypeError", error)
print("'3' == 3：", "3" == count, "  1 == 1.0：", 1 == 1.0, "  1 == True：", 1 == True)
print("{1: 'a', True: 'b'}：", {1: "a", True: "b"})
# endregion types

# region repeat
rows = [[]] * 3  # 三个位置放的是同一个列表
rows[0].append("x")
print("[[]] * 3 之后改第一行：", rows)
rows = [[] for _ in range(3)]  # 推导式每次新建一个
rows[0].append("x")
print("推导式建三行，改第一行：", rows)
# endregion repeat

# region mutate
messages = ["旧 1", "旧 2", "新 1", "旧 3"]
for text in messages:
    if text.startswith("旧"):
        messages.remove(text)
print("边遍历边 remove：", messages)
sessions = {"a": 0, "b": 5}
try:
    for key, idle in sessions.items():
        if idle == 0:
            del sessions[key]
except RuntimeError as error:
    print("边遍历边删字典的键：RuntimeError", error)
sessions = {"a": 0, "b": 5}
print("过滤出一个新字典：", {key: idle for key, idle in sessions.items() if idle > 0})
# endregion mutate
