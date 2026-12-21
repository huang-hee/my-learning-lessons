"""无需启动摄取服务就能运行的课程资料。"""

from grounded_types import Chunk, Scope, Source

TRAVEL: Scope = ("ops", "travel")
QUESTION = "上海住宿每晚上限是多少？"


def document(
    source_id: str,
    version: int,
    title: str,
    *paragraphs: str,
    scope: Scope = TRAVEL,
) -> Source:
    chunks = []
    start = 0
    for number, paragraph in enumerate(paragraphs, start=1):
        end = start + len(paragraph)
        chunks.append(Chunk(f"chunk-{number}", start, end))
        start = end + 2
    return Source(scope, source_id, version, title, "\n\n".join(paragraphs), tuple(chunks))


def travel_policy(version: int, amount: int, *, scope: Scope = TRAVEL) -> Source:
    return document(
        "travel-policy",
        version,
        "差旅管理办法",
        "🧳 差旅管理办法",
        f"第 4.2 条 上海住宿每晚上限 {amount} 元。超出部分须补充说明。",
        scope=scope,
    )
