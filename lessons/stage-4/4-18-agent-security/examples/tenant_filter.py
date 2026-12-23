"""两家公司共用一个检索服务：先查后筛会漏掉自己的结果，缓存键少了公司会串数据。"""

from collections.abc import Callable

# region search
CHUNKS = [  # (公司, 正文, 和问题的相似度)
    ("redrock", "红岩：出差事后补单", 0.93),
    ("redrock", "红岩：差旅标准", 0.91),
    ("bluesea", "蓝海：出差前提交申请单", 0.88),
    ("bluesea", "蓝海：直属主管审批", 0.80),
]


def filter_after(tenant: str, limit: int) -> list[str]:
    top = sorted(CHUNKS, key=lambda chunk: -chunk[2])[:limit]
    return [text for owner, text, _ in top if owner == tenant]


def filter_first(tenant: str, limit: int) -> list[str]:
    own = [chunk for chunk in CHUNKS if chunk[0] == tenant]
    return [text for _, text, _ in sorted(own, key=lambda chunk: -chunk[2])[:limit]]


# endregion search


# region cache
def ask_twice(key_of: Callable[[str, str], object]) -> list[str]:
    cache: dict[object, list[str]] = {}
    answers = []
    for tenant in ("redrock", "bluesea"):
        key = key_of(tenant, "出差前要做什么")
        if key not in cache:
            cache[key] = filter_first(tenant, 1)
        answers.append(f"{tenant} 看到 {cache[key][0]}")
    return answers


# endregion cache


if __name__ == "__main__":
    print("先查后筛：", filter_after("bluesea", 2))
    print("查询时就筛：", filter_first("bluesea", 2))
    print("缓存键只有问题：", ask_twice(lambda tenant, question: question))
    print("缓存键带公司：", ask_twice(lambda tenant, question: (tenant, question)))
