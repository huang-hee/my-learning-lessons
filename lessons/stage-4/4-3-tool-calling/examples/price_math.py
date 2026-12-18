"""对照浮点数直接乘法和整数分计算。"""

# region compare
print(f"直接用浮点数：{0.10 * 3}")
cents = 10 * 3
yuan, rest = divmod(cents, 100)
print(f"先用整数分：{cents} 分，格式化为 {yuan}.{rest:02d} 元")
# endregion compare
