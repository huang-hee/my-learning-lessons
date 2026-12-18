"""生成器、map、filter 只能遍历一次；第二次是空的，不报错。

运行：uv run python -m examples.once_only
"""

import sys

# region twice
lines = ["a", "", "b"]
non_empty = (line for line in lines if line)  # 圆括号：生成器表达式
print(f"第一次：{list(non_empty)}")
print(f"第二次：{list(non_empty)}")

upper = map(str.upper, lines)  # Python 3 的 map 也是惰性的，只能用一次
print(f"map 第一次：{list(upper)}，第二次：{list(upper)}")

numbers = range(3)  # range、list、dict 可以反复遍历
print(f"range 第一次：{list(numbers)}，第二次：{list(numbers)}")
# endregion twice

# region brackets
squares_list = [n * n for n in range(1_000_000)]  # 方括号：立即算完，一百万个数都在内存里
squares_gen = (n * n for n in range(1_000_000))  # 圆括号：用到一个才算一个
print(f"列表对象 {sys.getsizeof(squares_list) / 1024 / 1024:.1f} MB（还不算里面的整数）")
print(f"生成器对象 {sys.getsizeof(squares_gen)} 字节")
print(sum(n * n for n in range(1_000_000)))  # 生成器表达式是唯一的参数时，可以少写一层括号
# endregion brackets
