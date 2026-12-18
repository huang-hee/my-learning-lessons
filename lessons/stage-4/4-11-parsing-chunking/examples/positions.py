"""对照 Python 字符串坐标和 UTF-8 字节坐标。"""

# region code-points
raw = "去杭州🧳"
print("Python 码点数：", len(raw))
print("UTF-8 字节数：", len(raw.encode("utf-8")))
print("原文 [3,4)：", raw[3:4])
# endregion code-points
