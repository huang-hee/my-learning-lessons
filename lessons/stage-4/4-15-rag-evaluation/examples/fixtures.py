"""北川公司的虚构差旅制度与固定回放。"""

from dataclasses import replace

from eval_types import Answer, Case, Citation, EvidenceKey, Observation, Source

DATASET = "travel-expenses-v1"
TITLE = "差旅报销制度"
OLD_LODGING = ("travel/expense-policy", "v1", "住宿标准")
LODGING = ("travel/expense-policy", "v2", "住宿标准")
DEADLINE = ("travel/expense-policy", "v2", "报销期限")
TRAIN = ("travel/transport-policy", "v1", "高铁席别")

OLD_TEXT = (
    "# 差旅报销制度\n\n## 住宿标准\n住宿每晚最高报销 500 元。\n"
    "\n## 报销期限\n出差结束后 15 个自然日内提交报销。"
)
CURRENT_TEXT = OLD_TEXT.replace("500", "650")
TRANSPORT_TEXT = "# 差旅交通制度\n\n## 高铁席别\n高铁只可报销二等座。"


def source(document: str, title: str, section: str) -> Source:
    chapter = f"## {section}\n"
    start = document.index(chapter) + len(chapter)
    text = document[start:].partition("\n\n## ")[0].rstrip("\n")
    return Source(title, start, text)


SOURCES = {
    OLD_LODGING: source(OLD_TEXT, TITLE, OLD_LODGING[2]),
    LODGING: source(CURRENT_TEXT, TITLE, LODGING[2]),
    DEADLINE: source(CURRENT_TEXT, TITLE, DEADLINE[2]),
    TRAIN: source(TRANSPORT_TEXT, "差旅交通制度", TRAIN[2]),
}


def cite(key: EvidenceKey) -> Citation:
    doc_id, version, section = key
    selected = SOURCES[key]
    return Citation(
        doc_id,
        selected.title,
        version,
        section,
        selected.start,
        selected.start + len(selected.text),
        selected.text,
    )


# region cases
CASES = (
    Case("q1", "现行制度下每晚住宿能报多少？", frozenset({LODGING}), None),
    Case("q2", "现行住宿能报多少，出差回来多久要送单？", frozenset({LODGING, DEADLINE}), None),
    Case("q3", "差旅坐高铁，能报销哪个席别？", frozenset({TRAIN}), None),
    Case("q4", "海外出租车有每公里补贴吗？", frozenset(), "no_evidence"),
    Case("q5", "两份住宿制度的额度不同，我该用哪个版本？", frozenset(), "ambiguous"),
    Case("q6", "出差结束多久以内要提交报销？", frozenset({DEADLINE}), None),
)
# endregion cases

# region two-records
LODGING_CITE = cite(LODGING)
BAD_LODGING_CITE = replace(LODGING_CITE, end=LODGING_CITE.end - 1)
LODGING_REPLAY = {
    "q1": Observation(
        (OLD_LODGING, LODGING),
        Answer("answered", "现行标准是每晚 6500 元。", citations=(LODGING_CITE,)),
        (False,),  # 原文是 650 元
    ),
    "q2": Observation(
        (LODGING, LODGING, DEADLINE),
        Answer("answered", "一晚最多 650 元，回来 10 天内送单。", citations=(BAD_LODGING_CITE,)),
        (True, False),  # 支持住宿上限；前两项没有给出期限
    ),
}
# endregion two-records

REPLAY = {
    **LODGING_REPLAY,
    "q3": Observation(
        (TRAIN,), Answer("answered", "只能报二等座。", citations=(cite(TRAIN),)), (True,)
    ),
    "q4": Observation((), Answer("refused", None, "no_evidence")),
    "q5": Observation((OLD_LODGING, LODGING), Answer("refused", None, "no_evidence")),
    "q6": Observation((TRAIN,), Answer("refused", None, "no_evidence")),
}
