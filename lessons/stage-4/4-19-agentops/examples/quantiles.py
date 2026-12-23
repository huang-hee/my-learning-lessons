"""同样的平均耗时，两种完全不同的体验。"""

import use_solution  # noqa: F401
from metrics import percentile

# region compare
STEADY = [900, 950, 980, 1000, 1000, 1000, 1020, 1040, 1050, 1060] * 2
SPIKY = [400] * 18 + [6400, 6400]


def show(name: str, values: list[int]) -> None:
    average = sum(values) / len(values)
    p50, p95 = percentile(values, 50), percentile(values, 95)
    print(f"{name}：平均 {average:.0f} ms，P50 {p50} ms，P95 {p95} ms")


show("每次都差不多", STEADY)
show("大多很快，偶尔很慢", SPIKY)
print(f"1 到 20 的 P95：{percentile(range(1, 21), 95)}，只有一个数 7：{percentile([7], 95)}")
# endregion compare
