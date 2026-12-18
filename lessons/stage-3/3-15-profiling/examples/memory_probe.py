# region probe
import tracemalloc


def make_entries() -> list[bytearray]:
    return [bytearray(2048) for _ in range(300)]


tracemalloc.start()
before = tracemalloc.take_snapshot()
entries = make_entries()
after = tracemalloc.take_snapshot()
for row in after.compare_to(before, "lineno")[:3]:
    print(row)
entries.clear()
cleared = tracemalloc.take_snapshot()
print("清掉引用后：")
for row in cleared.compare_to(after, "lineno")[:2]:
    print(row)
tracemalloc.stop()
# endregion probe
