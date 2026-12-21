"""在工作区内已发布的分段中查找能直接引用的原文。"""

import re
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from math import sqrt
from unicodedata import normalize

from models import Chunk, Citation, RetrievalResult

# 每组别名共享一个二值向量维度。地点、编号和产品名保留为原样匹配的限定词。
_CONCEPTS = {
    "lodging": ("住宿", "酒店", "旅馆", "住酒店", "住店", "客房"),
    "nightly": ("每晚", "一晚", "每夜", "一夜", "按晚"),
    "daily": ("每天", "每日", "按日"),
    "ceiling": (
        "最高金额",
        "最高标准",
        "上限",
        "限额",
        "最多",
        "封顶",
        "不得高于",
        "不得超过",
        "不超过",
    ),
    "car_rental": ("租车", "车辆租赁", "汽车租赁"),
    "meal_allowance": ("餐补", "伙食补贴", "餐费补贴"),
    "warranty": ("保修期", "保修期限", "质保期", "质保期限", "保修"),
    "closed": ("休馆", "闭馆"),
}
_ALIASES = {alias: key for key, aliases in _CONCEPTS.items() for alias in aliases}
_ALIAS = re.compile("|".join(sorted(_ALIASES, key=len, reverse=True)))
_HAN = re.compile(r"[\u3400-\u9fff]+")
_WORD = re.compile(r"[^\W\u3400-\u9fff]+")
_ANCHOR = re.compile(r"[\u3400-\u9fff]+|[^\W\u3400-\u9fff]+")
_QUESTION_NOISE = re.compile(
    r"请问|想知道|麻烦|告诉我|什么时候|(?:是|为)?(?:多少钱|多少块钱|多少元|什么范围|多少到多少|"
    r"多长时间|多长|多久|多少|几天|几个月|什么)|"
    r"每周几|星期几|周几|礼拜几|怎么样|怎么|如何|哪一天|哪天|哪些|哪里|哪种|"
    r"是否|能否|能不能|可不可以|允许|可以报销|可以报|可以|能报销|可报销|能报|可报|"
    r"的|呢|吗|呀|"
    r"\b(?:what|which|when|how|much|many|is|are|was|the|a|an|for|of|to|please)\b"
)
_NUMBER = r"(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万亿]+)"
_AMOUNT = re.compile(
    rf"(?:(?:[¥$€]|人民币)\s*{_NUMBER}(?:\s*元)?|"
    rf"{_NUMBER}\s*(?:元|块钱|人民币|美元|港元|欧元|cny|usd))"
)
_DURATION = re.compile(rf"{_NUMBER}\s*(?:个?工作日|个?自然日|个?小时|分钟|年|个?月|天|周|秒)")
_WEEKDAY = re.compile(r"(?:星期|礼拜|周)[一二三四五六日天1-7]")
_RANGE = re.compile(rf"{_NUMBER}\s*(?:°c|度|元|%)?\s*[-~—–至到]\s*{_NUMBER}")
_FACT_NUMBER = re.compile(
    r"\d+(?:\.\d+)?|"
    r"[零〇一二两三四五六七八九十百千万亿]+(?=\s*[元天年月周个家台次人度级%])"
)
_POLICY = re.compile(r"不得|禁止|不允许|不可|不能|允许|可以|必须|应当|无需|可以不")
_DEMANDS = (
    (re.compile(r"每周几|星期几|周几|礼拜几"), _WEEKDAY),
    (re.compile(r"什么范围|多少到多少"), _RANGE),
    (re.compile(r"多少钱|多少块钱|多少元|how much"), _AMOUNT),
    (re.compile(r"多久|几天|几个月|多长时间"), _DURATION),
    (re.compile(r"多少|how many"), _FACT_NUMBER),
    (re.compile(r"是否|能否|能不能|可不可以|吗[?？!！。\s]*$"), _POLICY),
)
_SENTENCE_END = re.compile(r"[。！!?？\r\n]|(?<!\d)\.|\.(?!\d)")
_CLAUSE_END = re.compile(r"[，、；;]|(?<!\d),|,(?!\d)")
_UNRESOLVED = re.compile(
    r"待定|暂无|另行(?:确定|通知)|另有规定|参见|详见|见附件|以.+为准|没有规定|没有明确"
)
_INACTIVE = (
    r"(?:尚未|暂未|未正式|未)(?:生效|实施|执行)|待生效|将于[^。，；;]*生效|"
    r"(?:已经|已)(?:于[^。，；;]+)?(?:正式)?(?:废止|失效|过期|到期|取消)|"
    r"作废|停止执行|不再(?:适用|执行|采用|有效)"
)
_NON_CURRENT = re.compile(
    r"拟(?:定|调整|设|为)|计划(?:调整|实施|执行)|征求意见|草案|"
    rf"{_INACTIVE}|"
    r"(?:并不|并非|不)(?:适用|有效|执行|采用)|(?:并非|不是)(?:现行|当前|最终|上限|最高标准)"
)
_HISTORICAL = re.compile(r"^(?:此前|原标准|旧标准|旧版)|(?:此前|曾经|原定)(?:为|是|规定)")
_STATUS_LABELS = (
    r"征求意见稿?|草案|草稿|讨论稿|旧版|(?:已)?(?:废止|失效|过期|取消)|(?:尚未|暂未|未)生效"
)
_DOCUMENT_STATUS = re.compile(
    rf"[(\[]\s*(?:{_STATUS_LABELS})\s*(?:[,;:][^)\]]*)?[)\]]|"
    rf"(?:{_STATUS_LABELS})\s*$|^(?:{_STATUS_LABELS})\s*:"
)
_PRIOR_RULE = (
    r"(?:(?:上述|以上|上面的)(?:条款|规定|标准|上限|限额|调整|金额)?|"
    r"前款|本(?:条款|条)|该(?:条款|条|规定|标准|上限|限额|调整|金额))"
)
_SUPERSEDED_OR_DRAFT = r"(?:(?:已经|已)被[^。，,；;]+(?:替代|取代)|仅供(?:讨论|征求意见))"
_BACKWARD_NOTICE = re.compile(
    rf"^\s*{_PRIOR_RULE}?\s*(?:{_INACTIVE}|{_SUPERSEDED_OR_DRAFT})"
    r"\s*(?:[,，;；。.!！]|$)"
)
_AMOUNT_NOTICE = re.compile(
    rf"{_AMOUNT.pattern}\s*[,，;；]?\s*{_PRIOR_RULE}?\s*{_SUPERSEDED_OR_DRAFT}"
    r"\s*(?:[,，;；。.!！]|$)"
)
_CAP_GLUE = re.compile(
    r"\s*(?:金额|标准)?\s*(?:维持为|调整为|规定为|设为|定为|限制为|为|是|按|仍为)?\s*[:：]?\s*"
)
_ARTICLE = re.compile(r"^\s*(?:第\s*[\d.．一二三四五六七八九十]+\s*条\s*[:：]?\s*|#{1,6}\s+)?")
_MAX_QUOTE = 160
_REFUSAL = "未找到能直接支持该问题的原文，暂无法回答。"


@dataclass(frozen=True)
class RankedChunk:
    chunk: Chunk
    score: float
    has_evidence: bool


@dataclass(frozen=True)
class RetrievalOutcome:
    result: RetrievalResult
    ranked: list[RankedChunk]
    scanned_chunks: int


@dataclass(frozen=True)
class _Question:
    terms: set[str]
    concepts: set[str]
    anchors: tuple[str, ...]
    fact: re.Pattern[str] | None


@dataclass(frozen=True)
class _Evidence:
    citation: Citation
    value: tuple[str, ...]


def _normalize(text: str) -> str:
    return re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", normalize("NFKC", text).casefold())


def _terms(text: str) -> set[str]:
    terms = set(_WORD.findall(text))
    for run in _HAN.findall(text):
        terms.update(run[i : i + 2] for i in range(len(run) - 1))
        if len(run) == 1:
            terms.add(run)
    return terms


def _concepts(text: str) -> set[str]:
    return {_ALIASES[match[0]] for match in _ALIAS.finditer(text)}


def _parse_question(question: str) -> _Question:
    text = _normalize(question)
    concepts = _concepts(text)
    anchors = _QUESTION_NOISE.sub(" ", _ALIAS.sub(" ", text))
    fact = next((fact for trigger, fact in _DEMANDS if trigger.search(text)), None)
    if fact is _FACT_NUMBER:
        if "warranty" in concepts:
            fact = _DURATION
        elif "ceiling" in concepts and concepts & {"lodging", "car_rental", "meal_allowance"}:
            fact = _AMOUNT
    return _Question(_terms(text), concepts, tuple(_ANCHOR.findall(anchors)), fact)


def _score(query: _Question, text: str) -> float:
    lexical = len(query.terms & _terms(text)) / max(1, len(query.terms))
    concepts = _concepts(text)
    joint = len(query.concepts & concepts)
    semantic = joint / sqrt(len(query.concepts) * len(concepts)) if joint else 0.0
    return 0.55 * lexical + 0.45 * semantic


def _runs(text: str, separator: re.Pattern[str]) -> Iterator[tuple[int, int]]:
    start = 0
    for delimiter in separator.finditer(text):
        yield start, delimiter.end()
        start = delimiter.end()
    if start < len(text):
        yield start, len(text)


def _matches_anchor(anchor: str, text: str, words: set[str]) -> bool:
    if not _HAN.fullmatch(anchor):
        return anchor in words
    # 排除正文明确排除的主体。其他主体仍须在这一个分句里逐项匹配。
    literal = re.escape(anchor)
    excluded = rf"(?:非|除|不含){literal}|{literal}(?:以外|之外)"
    return anchor in text and not re.search(excluded, text)


def _fact_values(query: _Question, text: str) -> tuple[str, ...]:
    if query.fact is None:
        # 开放式查询仍须包含限定词之外的描述，只有标题或主题词不足以回答。
        rest = _ALIAS.sub(" ", text)
        for anchor in query.anchors:
            rest = rest.replace(anchor, "")
        description = _ANCHOR.findall(rest)
        return ("",) if sum(map(len, description)) >= 2 else ()
    matches = query.fact.finditer(text)
    if query.fact is _AMOUNT and "ceiling" in query.concepts:
        # 「上限为 650 元」给出了上限本身，「上限提高 50 元」只给出了变化量。
        ceilings = [
            match.end() for match in _ALIAS.finditer(text) if _ALIASES[match[0]] == "ceiling"
        ]
        return tuple(
            re.sub(r"\s+", "", match[0])
            for match in matches
            if any(
                end <= match.start() and _CAP_GLUE.fullmatch(text[end : match.start()])
                for end in ceilings
            )
        )
    return tuple(re.sub(r"\s+", "", match[0]) for match in matches)


def _matching_facts(query: _Question, sentence: str) -> Iterator[tuple[str, ...]]:
    for start, end in _runs(sentence, _CLAUSE_END):
        clause = sentence[start:end]
        if not query.concepts <= _concepts(clause):
            continue
        terms = set(_WORD.findall(clause))
        if all(_matches_anchor(anchor, clause, terms) for anchor in query.anchors):
            value = _fact_values(query, clause)
            if value:
                yield value


def _find_evidence(query: _Question, chunk: Chunk, next_sentence: str) -> list[_Evidence]:
    if not (query.anchors or query.concepts):
        return []
    title = _normalize(chunk.title)
    if _DOCUMENT_STATUS.search(title):
        return []
    evidence: list[_Evidence] = []
    sentences = [
        (start, end)
        for start, end in _runs(chunk.text, _SENTENCE_END)
        if chunk.text[start:end].strip()
    ]
    for index, (start, end) in enumerate(sentences):
        raw = chunk.text[start:end]
        prefix = _ARTICLE.match(raw)
        leading = prefix.end() if prefix else 0
        quote = raw[leading:].rstrip()
        if not quote or len(quote) > _MAX_QUOTE:
            continue
        body = _normalize(quote)
        if (
            "?" in body
            or _UNRESOLVED.search(body)
            or _NON_CURRENT.search(body)
            or _HISTORICAL.search(body)
            or _AMOUNT_NOTICE.search(body)
        ):
            continue
        following = next_sentence
        if index + 1 < len(sentences):
            next_start, next_end = sentences[index + 1]
            following = chunk.text[next_start:next_end]
        if _BACKWARD_NOTICE.match(_normalize(following)):
            continue
        values = list(_matching_facts(query, body))
        if not values:
            continue
        start += leading
        citation: Citation = {
            "sourceId": chunk.source_id,
            "title": chunk.title,
            "version": chunk.version,
            "chunkId": chunk.chunk_id,
            "start": chunk.start + start,
            "end": chunk.start + start + len(quote),
            "quote": quote,
        }
        evidence.extend(_Evidence(citation, value) for value in values)
    return evidence


def _chunk_key(chunk: Chunk) -> tuple[str, int, int, int, str]:
    return chunk.source_id, chunk.version, chunk.start, chunk.end, chunk.chunk_id


def _next_sentence(chunk: Chunk, neighbor: Chunk) -> str:
    if (
        chunk.source_id != neighbor.source_id
        or chunk.version != neighbor.version
        or chunk.end > neighbor.start
    ):
        return ""
    # 只取同一版本紧邻的第一句，不能让后文的独立条款覆盖当前条款。
    text = neighbor.text.lstrip()
    _, end = next(_runs(text, _SENTENCE_END), (0, 0))
    return text[:end]


def retrieve_with_diagnostics(
    question: str, chunks: Sequence[Chunk], *, limit: int = 5
) -> RetrievalOutcome:
    """在一次扫描中返回证据闸前的排名和最终对外结果。"""
    query = _parse_question(question)
    unique: dict[tuple[str, int, int, int], Chunk] = {}
    for chunk in sorted(chunks, key=_chunk_key):
        unique.setdefault(_chunk_key(chunk)[:4], chunk)

    candidates: list[tuple[RankedChunk, list[_Evidence]]] = []
    ordered = list(unique.values())
    for index, chunk in enumerate(ordered):
        next_sentence = (
            _next_sentence(chunk, ordered[index + 1]) if index + 1 < len(ordered) else ""
        )
        evidence = _find_evidence(query, chunk, next_sentence)
        score = _score(query, _normalize(chunk.text))
        if score > 0:
            candidates.append((RankedChunk(chunk, score, bool(evidence)), evidence))
    candidates.sort(key=lambda candidate: (-candidate[0].score, _chunk_key(candidate[0].chunk)))

    ranked = [hit for hit, _ in candidates[: max(0, limit)]]
    evidence = [item for _, items in candidates for item in items]
    result: RetrievalResult = {"status": "refused", "answer": _REFUSAL, "citations": []}
    if evidence and len({item.value for item in evidence}) == 1:
        citation = evidence[0].citation
        result = {"status": "answered", "answer": citation["quote"], "citations": [citation]}
    return RetrievalOutcome(result, ranked, len(unique))


def retrieve(question: str, chunks: Sequence[Chunk]) -> RetrievalResult:
    return retrieve_with_diagnostics(question, chunks).result
