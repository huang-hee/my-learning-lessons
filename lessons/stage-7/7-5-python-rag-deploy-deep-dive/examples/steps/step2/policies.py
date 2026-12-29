"""制度条款和打分。这个文件不用改。"""

from collections.abc import Iterable
from dataclasses import dataclass


@dataclass(frozen=True)
class Clause:
    library: str  # 属于哪个知识库，权限按知识库给
    doc_id: str
    version: int
    text: str

    @property
    def ref(self) -> str:
        return f"{self.library}/{self.doc_id}@{self.version}"


# 财务库里的四条都写着「住宿」，字面上比差旅库那条更像用户的问题
CLAUSES = [
    Clause("finance", "hotel-audit", 4, "住宿标准抽查：北京住宿超标的单据退回"),
    Clause("finance", "hotel-budget", 2, "北京住宿标准对应的部门预算是每季 40 万"),
    Clause("finance", "hotel-contract", 1, "北京住宿协议价：标准间每晚 480 元"),
    Clause("finance", "hotel-exception", 3, "住宿标准例外名单：北京展会期间不设上限"),
    Clause("travel", "expense-policy", 2, "出差住宿每晚最多报 650 元，凭发票报销"),
    Clause("travel", "meal-policy", 1, "出差餐费每天 120 元，不用发票"),
]


def pairs(text: str) -> set[str]:
    return {text[i : i + 2] for i in range(len(text) - 1)}


def rank(question: str, clauses: Iterable[Clause]) -> list[Clause]:
    """按和问题共有的两字片段数从多到少排，一个都不共有的不要。"""
    wanted = pairs(question)
    scored = [(len(wanted & pairs(clause.text)), clause) for clause in clauses]
    hits = [(score, clause) for score, clause in scored if score > 0]
    return [clause for _, clause in sorted(hits, key=lambda hit: -hit[0])]
