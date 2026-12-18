from functools import partial
from types import ModuleType

from lesson_kit import assert_equal, assert_raises, call_within


def test_heading_ranges(chunking: ModuleType) -> None:
    """按 Markdown 标题返回原文区间，保留标题、前言和换行"""
    preface = "范围🧳\u2028## 这段仍在同一行\r\n"
    first = "## 住宿标准\r\n住宿 500 元\r\n"
    second = "### 例外\r\n"
    third = "## 报销期限"
    text = preface + first + second + third
    expected = [
        chunking.Section(None, 0, len(preface)),
        chunking.Section("住宿标准", len(preface), len(preface + first)),
        chunking.Section("例外", len(preface + first), len(preface + first + second)),
        chunking.Section("报销期限", len(preface + first + second), len(text)),
    ]
    assert_equal(
        "检查区间是不是从原文标题首字符开始，前言和 CRLF 有没有被改写",
        expected=expected,
        actual=list(call_within(partial(chunking.parse_sections, text), seconds=2)),
    )
    first = "###### 用餐\n说明\n####### 不是标题\n"
    text = first + "## 住宿\n"
    assert_equal(
        "六个井号能开启新章，七个井号的行仍属于当前章",
        expected=[
            chunking.Section("用餐", 0, len(first)),
            chunking.Section("住宿", len(first), len(text)),
        ],
        actual=list(call_within(partial(chunking.parse_sections, text), seconds=2)),
    )
    for text, expected in [
        ("无独立标题", [chunking.Section(None, 0, len("无独立标题"))]),
        ("", []),
    ]:
        assert_equal(
            "没有标题时把全文当一段，空文档不生成区间",
            expected=expected,
            actual=list(call_within(partial(chunking.parse_sections, text), seconds=2)),
        )


def test_fenced_heading(chunking: ModuleType) -> None:
    """忽略三反引号代码围栏里的井号标题"""
    first = "## 填写示例\n```text\n## 这是示例数据\n```info\n## 仍在围栏内\n```  \n"
    second = "## 报销期限\n```\n## 没写闭合围栏"
    text = first + second
    assert_equal(
        "只在围栏外识别标题；围栏未闭合时一直延伸到文末",
        expected=[
            chunking.Section("填写示例", 0, len(first)),
            chunking.Section("报销期限", len(first), len(text)),
        ],
        actual=list(call_within(partial(chunking.parse_sections, text), seconds=2)),
    )


def test_fixed_windows(chunking: ModuleType) -> None:
    """定长切分按码点向前走，保留最后一小段"""
    text = "甲🧳é e\u0301乙"
    doc = chunking.Document("travel/a", "v1", "a.md", text)
    chunks = call_within(lambda: chunking.split_windows(doc, size=3), seconds=2)
    assert_equal(
        "检查定长步幅和最后一块的右端点",
        expected=[(0, 3, "甲🧳é"), (3, 6, " e\u0301"), (6, 7, "乙")],
        actual=[(c.start, c.end, c.text) for c in chunks],
    )
    empty = chunking.Document("travel/empty", "v1", "empty.md", "")
    assert_equal(
        "空文档不应生成空块",
        expected=[],
        actual=list(call_within(lambda: chunking.split_windows(empty, size=30), seconds=2)),
    )


def test_fixed_size(chunking: ModuleType) -> None:
    """定长块的上限必须大于零"""
    doc = chunking.Document("travel/a", "v1", "a.md", "")
    for size in (0, -4):
        assert_raises(
            ValueError,
            partial(chunking.split_windows, doc, size=size),
            note="size 为零或负数时，即使文档为空也要说明参数不合法",
            seconds=2,
        )


def test_windows_with_overlap(chunking: ModuleType) -> None:
    """重叠切分按 size 减 overlap 前进，到文末立即停止"""
    for text, size, overlap, expected in [
        ("甲乙🧳丁戊己庚辛壬", 5, 3, [(0, 5), (2, 7), (4, 9)]),
        ("甲乙🧳丁戊己庚辛", 4, 1, [(0, 4), (3, 7), (6, 8)]),
        ("甲乙", 5, 4, [(0, 2)]),
    ]:
        doc = chunking.Document("travel/a", "v1", "a.md", text)
        chunks = call_within(
            partial(chunking.split_windows, doc, size=size, overlap=overlap),
            seconds=2,
        )
        assert_equal(
            "检查重叠窗口的起点和终点，末端到过一次就不再创建尾块",
            expected=expected,
            actual=[(c.start, c.end) for c in chunks],
        )


def test_invalid_overlap(chunking: ModuleType) -> None:
    """重叠量不能为负，也不能达到或超过块的上限"""
    doc = chunking.Document("travel/a", "v1", "a.md", "")
    for overlap in (-1, 4, 5):
        assert_raises(
            ValueError,
            partial(chunking.split_windows, doc, size=4, overlap=overlap),
            note="禁止从重叠量算出空档、零步幅或负步幅",
            seconds=2,
        )


def test_section_windows(chunking: ModuleType) -> None:
    """结构切分不跨章节，长章节按上限继续切分"""
    text = "导语\r\n## 甲\r\n123456789xyz\r\n## 乙\r\nz"
    doc = chunking.Document("travel/a", "v1", "a.md", text)
    chunks = call_within(lambda: chunking.split_by_section(doc, size=10), seconds=2)
    assert_equal(
        "从每一章的原文起点重新计算窗口，章末小段留在本章",
        expected=[(0, 4), (4, 14), (14, 24), (24, 31)],
        actual=[(c.start, c.end) for c in chunks],
    )
    for size in (0, -1):
        assert_raises(
            ValueError,
            partial(chunking.split_by_section, doc, size=size),
            note=f"结构切分的 size 必须大于零，收到 {size} 时应拒绝切分",
            seconds=2,
        )


def test_chunk_section(chunking: ModuleType) -> None:
    """块完整落在一章时保留章名，跨章或在前言时章名为空"""
    text = "前言\n## 甲\n12345\n## 乙\n67890"
    doc = chunking.Document("travel/a", "v1", "a.md", text)
    windows = call_within(lambda: chunking.split_windows(doc, size=6), seconds=2)
    sections = call_within(lambda: chunking.split_by_section(doc, size=6), seconds=2)
    assert_equal(
        "同一个全局窗口如果跨了标题边界，就无法填唯一章名",
        expected=[None, "甲", None, "乙"],
        actual=[c.section for c in windows],
    )
    assert_equal(
        "同一章拆成多个块时，每块都保留该章的章名",
        expected=[None, "甲", "甲", "乙", "乙"],
        actual=[c.section for c in sections],
    )
    text = "## 住宿\n12345\n## 报销\n12345"
    doc = chunking.Document("travel/a", "v1", "a.md", text)
    overlapping = call_within(lambda: chunking.split_windows(doc, size=6, overlap=2), seconds=2)
    assert_equal(
        "重叠窗口完整落在一章时也要保留章名，跨章时留空",
        expected=["住宿", "住宿", None, "报销", "报销", "报销"],
        actual=[c.section for c in overlapping],
    )


def test_chunk_source(chunking: ModuleType) -> None:
    """三种切法都保留文档版本、来源和可逐字回查的偏移"""
    text = "🧳\r\n## 住宿\r\n同一句。\r\n## 住宿\r\n同一句。 "
    doc = chunking.Document("travel/source", "v2", "sample/expense-v2.md", text)
    for name, chunks in [
        ("定长", call_within(lambda: chunking.split_windows(doc, size=8), seconds=2)),
        ("重叠", call_within(lambda: chunking.split_windows(doc, size=8, overlap=3), seconds=2)),
        ("结构", call_within(lambda: chunking.split_by_section(doc, size=8), seconds=2)),
    ]:
        for c in chunks:
            assert_equal(
                f"{name}切分的块要能按来源和半开区间定位回原文",
                expected=(doc.doc_id, doc.version, doc.source, text[c.start : c.end], True),
                actual=(c.doc_id, c.version, c.source, c.text, 0 <= c.start < c.end <= len(text)),
            )
        covered = sorted({i for c in chunks for i in range(c.start, c.end)})
        assert_equal(
            f"{name}切分应保留原文里每个码点的坐标",
            expected=list(range(len(text))),
            actual=covered,
        )
