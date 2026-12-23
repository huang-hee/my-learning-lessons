from client import make_body, stream_reply
from lesson_kit import MockLlm, start_mock_llm
from llm_types import Chunk, Message
from usage import collect_usage, estimate_input, fits_context, teaching_cost

MESSAGES: list[Message] = [
    {"role": "system", "content": "用一句话回答。"},
    {"role": "user", "content": "你好🙂"},
]
RESERVED_OUTPUT = 10


def show_budget() -> bool:
    print("第 1 幕　发请求前预留输出位置")
    print(f"用户消息：{MESSAGES[-1]['content']}")
    estimate = estimate_input(MESSAGES)
    for window in (16, 32):
        fits = fits_context(estimate, RESERVED_OUTPUT, window)
        decision = "放行" if fits else "超出"
        print(f"输入估算 {estimate} + 输出预留 {RESERVED_OUTPUT}，窗口 {window}：{decision}")
    return fits_context(estimate, RESERVED_OUTPUT, 32)


def response_text(chunks: list[Chunk]) -> str:
    return "".join(
        choice["delta"].get("content") or ""
        for chunk in chunks
        for choice in chunk.get("choices", [])
    )


# region report
def show_turn(label: str, chunks: list[Chunk]) -> None:
    usage = collect_usage(chunks)
    cost = teaching_cost(usage)
    print(f"{label}：{response_text(chunks)}")
    fee = "未知" if cost is None else f"{cost:.6f} 元"
    if usage is None:
        print(f"  用量表：未上报 | 未上报 | 未上报 | {fee}")
    else:
        print(
            f"  用量表：{usage['prompt_tokens']} | {usage['completion_tokens']}"
            f" | {usage['total_tokens']} | {fee}"
        )


# endregion report


def show_stream(mock: MockLlm, *, include_usage: bool, temperature: float) -> None:
    body = make_body(
        MESSAGES,
        include_usage=include_usage,
        temperature=temperature,
        reserved_output=RESERVED_OUTPUT,
    )
    chunks = list(stream_reply(mock, body))
    show_turn(f"temperature={temperature}，include_usage={include_usage}", chunks)
    for chunk in chunks:
        if chunk.get("usage") is not None:
            print(f"  用量片的 choices：{chunk.get('choices')}")


def main() -> None:
    if not show_budget():
        return

    with start_mock_llm() as mock:
        print("第 2 幕　同样的文字，有无上报用量")
        print("  列：输入 | 输出 | 合计（token）| 教学费用")
        show_stream(mock, include_usage=True, temperature=0.2)
        show_stream(mock, include_usage=False, temperature=0.2)

        print("第 3 幕　模拟服务固定回复，调整采样参数")
        show_stream(mock, include_usage=True, temperature=1.0)


if __name__ == "__main__":
    main()
