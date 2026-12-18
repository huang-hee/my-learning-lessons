"""itertools 里处理长数据最常用的几个。

运行：uv run python -m examples.itertools_tour
"""

from itertools import chain, count, groupby, islice, pairwise

# region tour
print(list(islice(count(1), 3)))  # 只取前 3 个，count 本身没有尽头
print(list(chain([1, 2], (3, 4))))  # 首尾相接，不复制
print(list(pairwise([10, 13, 19])))  # 相邻两个一组，3.10 起

events = ["token", "token", "tool", "token"]
print([(kind, len(list(group))) for kind, group in groupby(events)])  # 只合并相邻的
print([(kind, len(list(group))) for kind, group in groupby(sorted(events))])  # 先排序才是按类型分组
# endregion tour
