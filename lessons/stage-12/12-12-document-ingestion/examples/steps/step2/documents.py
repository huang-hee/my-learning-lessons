from dataclasses import dataclass

MAX_UPLOAD_BYTES = 32_000


@dataclass(frozen=True)
class Chunk:
    chunk_id: str
    start: int
    end: int
    quote: str


# #region parse-upload
def parse_upload(body: bytes) -> str:
    if len(body) > MAX_UPLOAD_BYTES:
        raise ValueError("上传超过 32000 字节")
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError as error:
        raise ValueError("上传必须是 UTF-8 文本") from error
    if not text.strip():
        raise ValueError("正文不能为空")
    return text


# #endregion parse-upload


# #region split-text
def split_text(text: str) -> list[Chunk]:
    chunks: list[Chunk] = []
    start = 0
    position = 0
    for line in [*text.splitlines(keepends=True), ""]:
        if not line.strip():
            paragraph = text[start:position]
            if quote := paragraph.strip():
                left = start + len(paragraph) - len(paragraph.lstrip())
                right = left + len(quote)
                chunks.append(Chunk(f"chunk-{len(chunks) + 1}", left, right, quote))
            start = position + len(line)
        position += len(line)
    return chunks


# #endregion split-text


# #region build-index
def build_index(chunks: list[Chunk]) -> dict[str, list[str]]:
    index: dict[str, list[str]] = {}
    for chunk in chunks:
        text = chunk.quote.casefold()
        terms = {text[i : i + 2] for i in range(len(text) - 1) if text[i : i + 2].isalnum()}
        for term in sorted(terms):
            index.setdefault(term, []).append(chunk.chunk_id)
    return index


# #endregion build-index
