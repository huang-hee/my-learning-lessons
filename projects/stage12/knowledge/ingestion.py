import re
from collections.abc import Iterator

PARAGRAPH_BREAK = re.compile(r"\r?\n[^\S\r\n]*\r?\n")
MAX_CHUNK_LENGTH = 400


def chunk_ranges(text: str) -> Iterator[tuple[int, int]]:
    """按原文段落和句子边界找到可回读的字符区间。"""
    start = 0
    for separator in PARAGRAPH_BREAK.finditer(text):
        yield from split_paragraph(text, start, separator.start())
        start = separator.end()
    yield from split_paragraph(text, start, len(text))


def split_paragraph(text: str, start: int, end: int) -> Iterator[tuple[int, int]]:
    while start < end:
        while start < end and text[start].isspace():
            start += 1
        stop = min(start + MAX_CHUNK_LENGTH, end)
        if stop < end:
            sentence_end = max(
                text.rfind(mark, start + MAX_CHUNK_LENGTH // 2, stop) for mark in "。！？!?\n"
            )
            if sentence_end != -1:
                stop = sentence_end + 1
        last = stop
        while last > start and text[last - 1].isspace():
            last -= 1
        if last > start:
            yield start, last
        start = stop
