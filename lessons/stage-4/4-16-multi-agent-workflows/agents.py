"""两个角色的离线替身，不请求模型，判题和演示都能用。语料为虚构公司的差旅规则。"""

# region offline-agents
from workflow import Evidence, EvidenceSet, Request, Source

CORPUS: dict[tuple[str, Source], tuple[str, ...]] = {
    ("差旅报销", "handbook"): ("提交报销时须附行程单。", "申请应在返程后十日内提交。"),
    ("差旅报销", "faq"): ("电子行程单可上传原件。",),
    ("酒店预订", "handbook"): ("预订前须提交出差申请。",),
    ("酒店预订", "faq"): ("改签后可更新出差申请。",),
}
OFFLINE: set[Source] = set()  # 读不出来的资料，示例用它制造故障


async def research_agent(topic: str, source: Source) -> EvidenceSet:
    return tuple(Evidence(source, text) for text in CORPUS.get((topic, source), ()))


async def writer_agent(request: Request, evidence: EvidenceSet) -> EvidenceSet:
    if request.mode == "brief":
        return evidence[:1]
    return evidence


# endregion offline-agents
