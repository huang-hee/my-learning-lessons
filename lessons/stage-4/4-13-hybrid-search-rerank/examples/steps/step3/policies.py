from dataclasses import dataclass

type Vector = tuple[float, float, float]


# region types
@dataclass(frozen=True)
class Chunk:
    id: str
    text: str
    terms: tuple[str, ...]
    vector: Vector


@dataclass(frozen=True)
class Query:
    text: str
    terms: tuple[str, ...]
    vector: Vector


# endregion types


CHUNKS = (
    Chunk(
        "hotel-receipt",
        "TR-07：住宿报销须上传酒店发票和入住明细。",
        ("TR-07", "住宿", "报销", "发票", "入住明细"),
        (1, 0, 0.1),
    ),
    Chunk(
        "hotel-booking",
        "差旅酒店通过平台预订，订单确认单可作预订凭证。",
        ("差旅", "酒店", "预订", "确认单"),
        (1, 0, 0.4),
    ),
    Chunk(
        "rail",
        "TR-12：高铁报销须提交电子发票。",
        ("TR-12", "高铁", "报销", "发票", "提交"),
        (0, 1, 0.2),
    ),
    Chunk(
        "taxi",
        "TR-09：网约车报销须上传发票和行程单。",
        ("TR-09", "网约车", "报销", "发票", "行程单"),
        (0, 1, 0.6),
    ),
    Chunk(
        "deadline",
        "TR-03：出差结束后 15 个自然日内提交报销单。",
        ("TR-03", "报销", "提交", "期限"),
        (0, 0.2, 1),
    ),
    Chunk("advance", "TR-08：出发前可提交预支申请。", ("TR-08", "预支", "申请"), (0, 0, 1)),
    Chunk("car-rental", "租车前须经部门审批。", ("租车", "审批"), (0, 1, 0.3)),
)

# region queries
QUERIES = {
    "编号": Query("TR-09 规定了什么？", ("tr-09",), (0.1, 1, 0)),
    "改写": Query("住宾馆付完钱要留下什么证明？", ("住宾馆", "证明"), (1, 0, 0.1)),
    "排序": Query(
        "报销时哪种交通同时要提交发票和行程单？",
        ("报销", "发票", "行程单", "提交"),
        (0, 1, 0.1),
    ),
    "退化": Query("不问发票，报销最晚哪天提交？", ("报销", "提交", "期限"), (0, 0.2, 1)),
    "漏召回": Query("出差前可以提出先领一笔钱的请求吗？", ("出差前", "先领", "请求"), (0, 1, 0.1)),
}

RELEVANT = {
    "编号": {"taxi"},
    "改写": {"hotel-receipt"},
    "排序": {"taxi"},
    "退化": {"deadline"},
    "漏召回": {"advance"},
}
# endregion queries
