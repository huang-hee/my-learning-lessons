"""字典的顺序、sorted 和 list.sort。运行：uv run python examples/sorting.py"""

from collections import Counter

# region order
counts = {"search": 1, "2024": 1, "fetch": 1, "7": 1}
print("字典按插入顺序：", list(counts))
# endregion order

# region sort-none
tools = ["search", "fetch", "calc"]
result = tools.sort()
print("tools.sort() 返回：", result, "  tools 本身：", tools)
print("sorted 返回新列表：", sorted(["search", "fetch", "calc"]))
# endregion sort-none

# region key
pairs = [("fetch", 2), ("search", 3), ("code", 2), ("calc", 2)]
print("key=(次数, 名字), reverse=True：", sorted(pairs, key=lambda p: (p[1], p[0]), reverse=True))
print("key=(-次数, 名字)：           ", sorted(pairs, key=lambda p: (-p[1], p[0])))
print("只按次数，reverse=True：      ", sorted(pairs, key=lambda p: p[1], reverse=True))
# endregion key

# region names
names = ["fetch", "code", "Fetch"]
print("按码点顺序：", sorted(names))
# endregion names

# region hashable
by_pair = {("user", "2026-12-01"): 3}
print("元组当键：", by_pair[("user", "2026-12-01")])
for key in (["user", "2026-12-01"], ("user", ["2026-12-01"])):
    try:
        print({key: 3})
    except TypeError as error:
        print(f"{key} 当键：TypeError", error)


class Session:  # 自己定义的类，实例的属性可以随便改
    title = "新会话"


first, second = Session(), Session()
online = {first: "在线", second: "离线"}
first.title = "改过的标题"
print("实例当键：", online[first], len(online))
print("Counter：", Counter(["search", "fetch", "search"]).most_common())
# endregion hashable
