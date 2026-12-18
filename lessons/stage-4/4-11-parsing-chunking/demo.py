"""用虚构制度比较三种切分，不请求模型。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path.cwd()))
from chunking import Chunk, Document, split_by_section, split_windows  # noqa: E402

LESSON = Path(__file__).resolve().parent
SOURCE = "travel/expense-policy-v1.md"
SIZE = 50
OVERLAP = 16

# region evidence
EVIDENCE = {
    "住宿金额": "住宿每晚最高报销 500 元。",
    "报销期限": "出差结束后 15 个自然日内提交报销。",
    "展会审批": "遇到展会时，超出标准须在订房前获得审批。",
    "补交期限": "系统维护时，在恢复后 2 个工作日内补交。",
    "标题与金额": "## 住宿标准\nTRAVEL-07：住宿每晚最高报销 500 元。",
}


def find_evidence(chunks: list[Chunk], evidence: str) -> Chunk | None:
    return next((chunk for chunk in chunks if evidence in chunk.text), None)


# endregion evidence


def main() -> None:
    text = (LESSON / "examples" / SOURCE).read_bytes().decode("utf-8")
    doc = Document("travel/expense-policy", "v1", SOURCE, text)
    strategies = [
        ("定长", split_windows(doc, size=SIZE)),
        ("重叠", split_windows(doc, size=SIZE, overlap=OVERLAP)),
        ("结构", split_by_section(doc, size=SIZE)),
    ]

    print(f"第 ① 幕　比较窗口（原文 {len(text)} 码点，块上限 {SIZE}，重叠 {OVERLAP}）")
    for name, chunks in strategies:
        intervals = " ".join(f"[{c.start},{c.end})" for c in chunks)
        total = sum(len(c.text) for c in chunks)
        print(f"{name}：{len(chunks)} 块，合计 {total} 码点 | {intervals}")

    print("\n第 ② 幕　检查证据能否完整留在一个块里")
    for label, evidence in EVIDENCE.items():
        marks = [
            f"{name} {'✓' if find_evidence(chunks, evidence) else '×'}"
            for name, chunks in strategies
        ]
        print(f"{label}：{' | '.join(marks)}")

    print("\n第 ③ 幕　用结构切分的块回查原文")
    hit = find_evidence(strategies[-1][1], EVIDENCE["住宿金额"])
    if hit is None:
        print("没有包含完整住宿金额的块")
    else:
        print(f"{hit.doc_id} {hit.version} | {hit.source} | {hit.section} [{hit.start},{hit.end})")
        if (hit.doc_id, hit.version, hit.source) != (doc.doc_id, doc.version, doc.source):
            print("块的文档 ID、版本或来源与已载入的原文不符")
        elif 0 <= hit.start < hit.end <= len(doc.text):
            print(f"切片与块正文相同：{doc.text[hit.start : hit.end] == hit.text}")
        else:
            print("块的区间不在已载入的原文范围内")


if __name__ == "__main__":
    main()
