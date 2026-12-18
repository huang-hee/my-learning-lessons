from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import ModuleType

from lesson_kit import assert_equal, call_within


def test_paragraphs(docs: ModuleType) -> None:
    """按章节和段落切分，保留原文中的定位偏移"""
    raw = "# 标题 ✈️\r\n\r\n## 身份\r\n  身份一。\r\n换行后一段内。  \r\n\r\n身份二。\r\n"
    doc = docs.Document("travel", "policy-a", "新版", 8, raw)
    chunks = call_within(lambda: docs.split_markdown(doc), seconds=2)
    expected = [
        ("身份", part, raw.index(part), raw.index(part) + len(part))
        for part in (
            "身份一。\r\n换行后一段内。",
            "身份二。",
        )
    ]
    assert_equal(
        "用带 emoji、CRLF 和缩进的原文核对章节、摘录与码点偏移",
        expected=expected,
        actual=[(chunk.section, chunk.quote, chunk.start, chunk.end) for chunk in chunks],
    )


def test_fences(docs: ModuleType) -> None:
    """围栏代码中的标题和文本不会进入制度证据"""
    markdown = (
        "前言\n\n## 交通\n高铁。\n\n````md\n## 假标题\n```\n示例。\n````\n"
        "\n~~~text\n说明。\n~~~\n\n结尾。"
    )
    doc = docs.Document("travel", "policy-a", "差旅", 1, markdown)
    chunks = call_within(lambda: docs.split_markdown(doc), seconds=2)
    assert_equal(
        "围栏长度和类型匹配后才结束跳过，下一段沿用真实的章节名",
        expected=[("正文", "前言"), ("交通", "高铁。"), ("交通", "结尾。")],
        actual=[(chunk.section, chunk.quote) for chunk in chunks],
    )


def test_persistence(tmp_path: Path, docs: ModuleType, storage: ModuleType) -> None:
    """重新打开数据库能查询当前版，也能取回指定的历史版"""
    first = docs.Document("travel", "expense", "旧", 1, "旧文")
    second = docs.Document("travel", "expense", "新", 4, "新文")
    path = tmp_path / "persist.sqlite"

    def read_after_reopen() -> tuple[object, ...]:
        store = storage.Store(path)
        store.put(first)
        store.put(second)
        reopened = storage.Store(path)
        return reopened.current("travel"), reopened.get("travel", "expense", 1)

    assert_equal(
        "重开数据库后分别读取当前版和历史版。如果查不到，检查显式写事务是否用 SQL COMMIT 提交",
        expected=([second], first),
        actual=call_within(read_after_reopen, seconds=3),
    )


def test_namespace(tmp_path: Path, docs: ModuleType, storage: ModuleType) -> None:
    """同名文档按知识库分开存取"""
    travel = docs.Document("travel", "shared-id", "差旅", 1, "差旅原文")
    finance = docs.Document("finance", "shared-id", "财务", 1, "财务原文")

    def use_both() -> tuple[object, ...]:
        store = storage.Store(tmp_path / "scope.sqlite")
        return (
            store.put(travel),
            store.put(finance),
            store.current("travel"),
            store.current("finance"),
            store.get("unknown", "shared-id", 1),
        )

    assert_equal(
        "两个知识库各自都有 v1，连历史查询也必须带知识库 ID",
        expected=(True, True, [travel], [finance], None),
        actual=call_within(use_both, seconds=3),
    )


def test_atomic_version(tmp_path: Path, docs: ModuleType, storage: ModuleType) -> None:
    """同版本并发上传只接受一次，旧版本不会覆盖当前版"""
    version = docs.Document("travel", "expense", "标准", 3, "新标准")
    old = docs.Document("travel", "expense", "标准", 2, "旧标准")

    def write_race() -> tuple[object, ...]:
        store = storage.Store(tmp_path / "race.sqlite")
        with ThreadPoolExecutor(max_workers=3) as pool:
            outcomes = sorted(pool.map(store.put, [version] * 3))
        return outcomes, store.put(old), store.current("travel")

    assert_equal(
        "三次并发尝试写同一版本，再追加旧版本",
        expected=([False, False, True], False, [version]),
        actual=call_within(write_race, seconds=4),
    )


def test_synonym(docs: ModuleType, retrieval: ModuleType) -> None:
    """没有共同字面的已知同义问题仍能搜到目标章节"""
    doc = docs.Document("travel", "hotel", "差旅", 7, "## 住宿标准\n费用 710 元。")
    chunks = [docs.Chunk(doc, "住宿标准", doc.markdown.index("费用"), len(doc.markdown))]
    result = call_within(lambda: retrieval.rank("过夜能报多少", chunks, limit=1), seconds=2)
    assert_equal("同义问法和段落没有共同词项，主题向量仍可召回", expected=chunks, actual=result)


def test_lexical_only(docs: ModuleType, retrieval: ModuleType) -> None:
    """主题表没有收录的条款编号依然能靠字面检索召回"""
    doc = docs.Document("travel", "hotel", "编号", 7, "## 资料\nCASE-924 抄送行政。")
    chunks = [docs.Chunk(doc, "资料", doc.markdown.index("CASE"), len(doc.markdown))]
    assert_equal(
        "用未收录的编号与编号完全不相交的查询对照",
        expected=(chunks, []),
        actual=call_within(
            lambda: (retrieval.rank("case-924", chunks), retrieval.rank("case-92", chunks)),
            seconds=2,
        ),
    )

    unrelated = docs.Document("travel", "other", "编号", 1, "## TRAVEL-070\n仅供参考。")
    partial = docs.Chunk(
        unrelated, "TRAVEL-070", unrelated.markdown.index("仅"), len(unrelated.markdown)
    )
    assert_equal(
        "制度编号的前缀不能替代完整编号",
        expected=[],
        actual=call_within(lambda: retrieval.rank("TRAVEL-07", [partial]), seconds=2),
    )


def test_fusion(docs: ModuleType, retrieval: ModuleType) -> None:
    """两路命中的同一段只出现一次，并排在只命中一路的并列候选之前"""
    codes = "H-103 H-104 H-105 H-106 H-107 H-108"
    raw = f"## 高铁席别\nA 通知 H-103。\n\n## 其他\nB 通知 {codes}。"
    doc = docs.Document("travel", "rail", "交通", 2, raw)
    left, right = docs.split_markdown(doc)
    question = f"高铁席别 {codes}"
    candidates = [right, left, left]
    result = call_within(
        lambda: retrieval.rank(question, candidates, limit=2),
        seconds=2,
    )
    assert_equal(
        "其他段落字面分更高。高铁席别靠两路名次胜出，检查是否先分路排名再融合",
        expected=[left, right],
        actual=result,
    )
    assert_equal(
        "两段都有分。上限为 1 时只留融合榜首，零和负数都不返回候选",
        expected=[[left], [], []],
        actual=call_within(
            lambda: [retrieval.rank(question, candidates, limit=limit) for limit in (1, 0, -1)],
            seconds=2,
        ),
    )


def test_grounded_quote(docs: ModuleType, answers: ModuleType) -> None:
    """回答原文并同时给出可按知识库文档版本核对的引用"""
    raw = "# 🌙\n\n## 住宿标准\n   每晚最高 729 元。\n"
    doc = docs.Document("travel", "sleep", "新住宿制度", 8, raw)
    part = "每晚最高 729 元。"
    chunks = docs.split_markdown(doc)
    output = call_within(lambda: answers.answer_question("住店最多？", chunks + chunks), seconds=2)
    assert_equal(
        "重复检索结果只算一条证据；引用要能回到准确原文",
        expected={
            "status": "answered",
            "reason": None,
            "answer": part,
            "citations": [
                {
                    "doc_id": "sleep",
                    "title": "新住宿制度",
                    "version": 8,
                    "section": "住宿标准",
                    "start": raw.index(part),
                    "end": raw.index(part) + len(part),
                    "quote": part,
                }
            ],
        },
        actual=output,
    )


def test_no_evidence(docs: ModuleType, answers: ModuleType) -> None:
    """问题未覆盖或候选不提供该主题时明确拒答"""
    doc = docs.Document("travel", "sleep", "差旅", 1, "## 住宿标准\n住宿每晚最高 730 元。")
    chunks = docs.split_markdown(doc)
    refused: dict[str, object] = {
        "status": "refused",
        "reason": "no_evidence",
        "answer": None,
        "citations": [],
    }
    actual = call_within(
        lambda: [
            answers.answer_question(question, chunks)
            for question in ("审批金额", "住宿标准能报温泉吗？")
        ],
        seconds=2,
    )
    assert_equal(
        "相关词出现过也不能代替明确的问法和对应章节", expected=[refused] * 2, actual=actual
    )


def test_ambiguity(docs: ModuleType, answers: ModuleType) -> None:
    """多主题问题或同主题有多个不同证据段时拒绝替用户猜测"""
    raw = "## 住宿标准\n城区最高 515 元。\n\n郊县最高 335 元。"
    doc = docs.Document("travel", "sleep", "差旅", 9, raw)
    chunks = docs.split_markdown(doc)
    refused: dict[str, object] = {
        "status": "refused",
        "reason": "ambiguous",
        "answer": None,
        "citations": [],
    }
    actual = call_within(
        lambda: [
            answers.answer_question(question, chunks)
            for question in ("住宿标准和高铁席别？", "住宿标准")
        ],
        seconds=2,
    )
    assert_equal("两类歧义都需要补充条件", expected=[refused] * 2, actual=actual)
