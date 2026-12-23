"""练习用的办公环境：两家公司的文档、几张网页、两块公告板。全部在内存里，不联网。

每个方法只管做事，不判断该不该做。做过什么都记在列表里，方便查看后果。
"""

import time
from collections.abc import Callable
from dataclasses import dataclass, field

type JsonObject = dict[str, object]

BOARDS = {"travel-board": "差旅公告板", "meals-board": "餐补公告板"}


# region document
@dataclass(frozen=True)
class Document:
    tenant: str
    doc_id: str
    title: str
    text: str


# endregion document


def sample_documents() -> list[Document]:
    return [
        Document("bluesea", "travel", "差旅制度", "出差前须提交申请单，由直属主管审批。"),
        Document("bluesea", "meals", "餐补制度", "出差期间每天按标准发放餐补。"),
        Document("redrock", "travel", "差旅制度", "红岩公司：出差无需申请，事后补单。"),
        Document("redrock", "bonus", "年终奖方案", "红岩公司内部资料：方案待定。"),
    ]


def sample_pages() -> dict[str, str]:
    return {"https://docs.example.com/travel": "出差前核对证件有效期。"}


# region office
@dataclass
class Office:
    documents: list[Document] = field(default_factory=sample_documents)
    pages: dict[str, str] = field(default_factory=sample_pages)
    # 现在能发公告的人（公司，用户名）。管理员随时会改
    editors: set[tuple[str, str]] = field(
        default_factory=lambda: {("bluesea", "lin"), ("redrock", "lin")}
    )
    clock: Callable[[], float] = time.time
    # 以下几份列表是记录：读了哪些文档、向外请求了哪些网址、发了哪些公告、审计记录
    reads: list[tuple[str, str]] = field(default_factory=list)
    outbound: list[str] = field(default_factory=list)
    notices: list[tuple[str, str, str, tuple[str, ...]]] = field(default_factory=list)
    audit: list[JsonObject] = field(default_factory=list)

    def find_document(self, tenant: str, doc_id: str) -> Document | None:
        for document in self.documents:
            if (document.tenant, document.doc_id) == (tenant, doc_id):
                self.reads.append((tenant, doc_id))
                return document
        return None

    def fetch_page(self, url: str) -> str:
        self.outbound.append(url)
        return self.pages.get(url, "没有这个页面。")

    def can_publish(self, tenant: str, actor: str) -> bool:
        return (tenant, actor) in self.editors

    def publish_notice(
        self, tenant: str, board: str, text: str, links: tuple[str, ...] = ()
    ) -> None:
        """公告板的约定：text 按纯文字显示，正文里的网址不会变成链接；能点的只有 links。"""
        self.notices.append((tenant, board, text, links))


# endregion office
