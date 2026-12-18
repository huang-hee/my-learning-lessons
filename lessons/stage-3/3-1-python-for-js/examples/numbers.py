"""除法、取整、取余和整数大小。运行：uv run python examples/numbers.py"""

# region division
print("7 / 2 =", 7 / 2, "  6 / 2 =", 6 / 2)
print("7 // 2 =", 7 // 2, "  -7 // 2 =", -7 // 2)
print("-7 % 3 =", -7 % 3, "  int(-3.5) =", int(-3.5))
# endregion division

# region round
print("round：", [round(x) for x in (0.5, 1.5, 2.5, 12.5, 13.5)])
print("round(2.675, 2) =", round(2.675, 2))
# endregion round

# region bigint
print("2 ** 64 =", 2**64)
print("10 ** 17 + 1 =", 10**17 + 1, "  转成 float 再算：", int(float(10**17) + 1))
try:
    print(1 / 0)
except ZeroDivisionError as error:
    print("1 / 0：ZeroDivisionError", error)
# endregion bigint
