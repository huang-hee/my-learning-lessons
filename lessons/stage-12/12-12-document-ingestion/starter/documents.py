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
    # TODO：校验字节数和编码后返回原文。
    return ""


# #endregion parse-upload


# #region split-text
def split_text(text: str) -> list[Chunk]:
    # TODO：按空行切段，记录原文范围。
    return []


# #endregion split-text


# #region build-index
def build_index(chunks: list[Chunk]) -> dict[str, list[str]]:
    # TODO：用词项找到含它的段落 ID。
    return {}


# #endregion build-index
