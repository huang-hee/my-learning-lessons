"""遍历时常用的 enumerate、items 和 zip。运行：uv run python examples/loops.py"""

# region loops
tools = ["search", "calc", "fetch"]
for index, tool in enumerate(tools, start=1):  # 对应 tools.entries()，start 省略时从 0 开始
    print(index, tool)

limits = {"search": 5, "calc": 2}
print("直接遍历字典拿到的是键：", list(limits))
for tool, limit in limits.items():  # 对应 Object.entries(limits)
    print(f"{tool} 最多 {limit} 次")
# endregion loops

# region zip
calls = ["查天气", "查汇率", "查航班"]
results = ["晴", "7.1"]  # 少了一个结果
print("zip：", list(zip(calls, results)))
try:
    list(zip(calls, results, strict=True))
except ValueError as error:
    print("strict=True：ValueError", error)
# endregion zip
