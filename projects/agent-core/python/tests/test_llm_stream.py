import asyncio
from collections.abc import AsyncIterator

from agent_core.llm.accumulator import ReplyAccumulator
from agent_core.llm.sse import read_sse_data


async def chunks(*parts: bytes) -> AsyncIterator[bytes]:
    for part in parts:
        yield part


async def datas(*parts: bytes) -> list[str]:
    return [data async for data in read_sse_data(chunks(*parts))]


def chunk(**delta: object) -> dict[str, object]:
    return {"choices": [{"index": 0, "delta": delta}]}


class TestReadSse:
    async def test_chunks_split_anywhere(self) -> None:
        raw = b'data: {"a":1}\n\ndata: [DONE]\n\n'
        assert await datas(*(raw[i : i + 1] for i in range(len(raw)))) == ['{"a":1}', "[DONE]"]

    async def test_multibyte_character_split(self) -> None:
        raw = "data: 你好\n\n".encode()
        assert await datas(raw[:7], raw[7:]) == ["你好"]

    async def test_crlf_multiline_comments_and_other_fields(self) -> None:
        raw = b": ping\r\nevent: x\r\nid: 1\r\ndata: a\r\ndata: b\r\n\r\n"
        assert await datas(raw) == ["a\nb"]

    async def test_lone_cr_is_a_line_end(self) -> None:
        assert await datas(b"data: a\r\rdata: b\r\r") == ["a", "b"]

    async def test_crlf_split_between_chunks_counts_once(self) -> None:
        assert await datas(b"data: a\r", b"\n\r", b"\ndata: b\r\n\r\n") == ["a", "b"]

    async def test_stream_ending_with_lone_cr(self) -> None:
        assert await datas(b"data: a\r\r") == ["a"]

    async def test_unicode_line_separators_stay_inside_json(self) -> None:
        # str.splitlines()（也就是 httpx 的 aiter_lines）会在   处断开，SSE 不会
        raw = 'data: {"t":"a b\x1cc"}\n\n'.encode()
        assert await datas(raw) == ['{"t":"a b\x1cc"}']

    async def test_closing_early_stops_reading(self) -> None:
        read: list[int] = []

        async def endless() -> AsyncIterator[bytes]:
            for index in range(1000):
                read.append(index)
                yield b"data: x\n\n"
                await asyncio.sleep(0)

        stream = read_sse_data(endless())
        assert await anext(stream) == "x"
        await stream.aclose()
        assert len(read) == 1


class TestReplyAccumulator:
    def test_text_in_order_and_new_text_returned(self) -> None:
        accumulator = ReplyAccumulator()
        assert accumulator.add(chunk(content="你")) == "你"
        assert accumulator.add(chunk(content="好")) == "好"
        assert accumulator.result().content == "你好"

    def test_tool_calls_joined_by_index(self) -> None:
        accumulator = ReplyAccumulator()
        first = {"index": 1, "id": "b", "function": {"name": "save_note", "arguments": "{"}}
        accumulator.add(chunk(tool_calls=[first]))
        accumulator.add(chunk(tool_calls=[{"index": 0, "id": "a", "function": {"name": "calc"}}]))
        accumulator.add(chunk(tool_calls=[{"index": 1, "function": {"arguments": "}"}}]))
        calls = accumulator.result().tool_calls
        assert [(c.id, c.name, c.arguments) for c in calls] == [
            ("a", "calc", ""),
            ("b", "save_note", "{}"),
        ]

    def test_unknown_fields_usage_chunk_and_bool_index_ignored(self) -> None:
        accumulator = ReplyAccumulator()
        assert accumulator.add({"choices": [], "usage": {"total_tokens": 3}}) == ""
        assert accumulator.add({"obfuscation": "x", **chunk(content="a")}) == "a"
        accumulator.add(chunk(tool_calls=[{"index": True, "function": {"name": "x"}}]))
        assert accumulator.add([1, 2]) == ""
        assert accumulator.result().tool_calls == []

    def test_surrogate_pair_split_across_chunks(self) -> None:
        accumulator = ReplyAccumulator()
        # 😀 是 😀，两半分在两个分片里
        assert accumulator.add(chunk(content="a\ud83d")) == "a"
        assert accumulator.add(chunk(content="\ude00b")) == "😀b"
        assert accumulator.result().content == "a😀b"

    def test_lone_surrogates_replaced(self) -> None:
        accumulator = ReplyAccumulator()
        accumulator.add(chunk(content="\ude00x"))
        accumulator.add(chunk(content="\ud83d"))
        assert accumulator.result().content == "�x�"
        assert accumulator.result().content.encode()
