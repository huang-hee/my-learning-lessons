"""for 里 break 不会关闭生成器。显式 close() 会立即执行它的 finally。

运行：uv run python -m examples.when_closed
"""

# region numbered
from collections.abc import Generator
from contextlib import closing


def numbered(name: str) -> Generator[int, None, None]:
    print(f"  {name}：打开")
    try:
        yield from range(1, 4)
    finally:
        print(f"  {name}：关闭")  # 生成器被关闭时，在 yield 处抛出 GeneratorExit，finally 照常执行


# endregion numbered

# region cases
print("① 变量还引用着生成器")
gen = numbered("A")
for _ in gen:
    break
print("  for 循环结束了")
del gen  # 最后一个引用没了
print("  del gen 之后")

print("② 生成器只在 for 里用")
for _ in numbered("B"):
    break
print("  for 循环结束了")

print("③ 用 contextlib.closing 包住")
with closing(numbered("C")) as gen:
    for _ in gen:
        break
    print("  for 循环结束了")
print("  with 块结束了")
# endregion cases
