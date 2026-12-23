"""发起之前预留多少，实际花了多少。请求本机的模拟模型。"""

import asyncio

import use_solution  # noqa: F401
from agent import charged, run_agent
from chat import chat_model
from desk import Desk
from lesson_kit import start_mock_llm
from state import Limits, start_run

if __name__ == "__main__":
    with start_mock_llm() as mock:
        run = start_run(
            '查上海天气 [[scenario:call-tool]] {"name":"get_weather","arguments":{"city":"上海"}}'
        )
        asyncio.run(run_agent(run, chat_model(mock.base_url), Desk(), Limits()))
        for row in run.ledger:
            if row.usage:
                tokens = f"输入 {row.usage.input_tokens}，输出 {row.usage.output_tokens}"
                print(f"{row.label}：预留 {row.reserved} 微元；{tokens}，实际 {charged(row)} 微元")
            else:
                print(f"{row.label}：没有模型费用")
        print(f"合计 {sum(map(charged, run.ledger)) / 1_000_000:.6f} 元")
