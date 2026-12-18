"""len 数的是码点。运行：uv run python examples/strings.py"""

import unicodedata

# region length
for text in ["abc", "你好", "😀", "👍🏽", "👨‍👩‍👧"]:
    points = " ".join(f"U+{ord(char):04X}" for char in text)
    print(f"{text}  len = {len(text)}  码点：{points}")
print("切片 '👨‍👩‍👧'[:2] →", repr("👨‍👩‍👧"[:2]))
# endregion length

# region graphemes
if hasattr(unicodedata, "iter_graphemes"):  # 3.15 起才有
    print("按字素数：", len(list(unicodedata.iter_graphemes("👨‍👩‍👧"))))
# endregion graphemes
