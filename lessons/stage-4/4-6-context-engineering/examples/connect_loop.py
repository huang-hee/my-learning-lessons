"""把压缩接到 4.5 的循环上：每次请求之前压缩，摘要也记进同一本账。请求本机的模拟模型。

agent、chat、state、desk 用 4.5 的，compact、context、store、summary、tools 用这节课的。
"""

import asyncio
import json
import sys
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path

import use_solution  # noqa: F401

STAGE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(STAGE / "4-5-stop-budget-recovery" / "solution"))

from agent import call_model, charged, run_agent  # noqa: E402
from chat import ChatMessage, Choice, Model, ModelError, chat_model  # noqa: E402
from compact import fit, offload  # noqa: E402
from context import Context, Window, append, load, to_messages  # noqa: E402
from desk import Tool  # noqa: E402
from history import find_problem  # noqa: E402
from lesson_kit import start_mock_llm  # noqa: E402
from state import Limits, Run, start_run  # noqa: E402
from store import Store  # noqa: E402
from summary import summarize_with  # noqa: E402
from tasks import SYSTEM, pretend_summary, read_month  # noqa: E402
from tokens import count_message  # noqa: E402
from tools import JsonObject, read_report, tool_definitions  # noqa: E402

WINDOW = Window(limit=4000, trigger=3000, target=1800, summary=300, keep=3)


class ReportDesk:
    """把这节课的两个工具包成 4.5 的 ToolDesk。"""

    tools: Mapping[str, Tool] = {"read_report": Tool("read"), "read_saved": Tool("read")}

    def __init__(self, store: Store) -> None:
        self.store = store

    async def call(self, name: str, arguments: str, key: str) -> JsonObject:
        fields = json.loads(arguments)
        if name == "read_saved":
            text = self.store.read(fields["saved"], fields["start"])
        else:
            text = read_report(fields["month"])
        result: JsonObject = json.loads(text)
        return result


# region compressor
class Compressor:
    """传给 run_agent 的 prepare。只决定这次发什么，run.messages 一条都不动。"""

    def __init__(self, writer: Model, limits: Limits, store: Store) -> None:
        self.writer, self.limits, self.store = writer, limits, store
        self.context: Context | None = None
        self.taken = 0  # run.messages 里已经放进 context 的条数

    async def __call__(self, run: Run) -> list[ChatMessage]:
        added = [
            offload(message, self.store, 1000) if message["role"] == "tool" else message
            for message in run.messages[self.taken :]
        ]
        context = append(self.context, added) if self.context else load(added)
        summarize = summarize_with(self.charge_to(run))
        fitted = await fit(context, WINDOW, count_message, self.store, summarize)
        # 超时、取消都会在上一行抛出，走不到这里：两个字段一起不变，下次重新取这些消息
        self.context, self.taken = fitted, len(run.messages)
        return to_messages(fitted)

    def charge_to(self, run: Run) -> Model:
        """写摘要也走 call_model：同样先查步数和预算，先记账再发。"""

        async def ask(messages: list[ChatMessage], max_output: int) -> Choice:
            limits = replace(self.limits, retries=0, output_tokens=max_output)
            start = len(run.ledger)
            try:
                choice = await call_model(run, self.writer, limits, 0, messages, lambda: [])
            finally:  # 中途被打断，这一笔也标明是写摘要
                for row in run.ledger[start:]:
                    row.label = "写摘要"
            if isinstance(choice, str):  # 步数或预算不够，按摘要失败处理
                raise ModelError("llm_error", f"没有写摘要：{choice}")
            return choice

        return ask


# endregion compressor


def scripted(base_url: str) -> tuple[Model, Model]:
    """答复按剧本来，但每次都真的发给模拟服务：历史不合法会被拒绝，用量也由它给出。"""
    reader = chat_model(base_url, definitions=tool_definitions)
    plain = chat_model(base_url, definitions=lambda: [])
    months = iter(range(1, 25))

    async def agent_model(messages: list[ChatMessage], max_output: int) -> Choice:
        usage = (await reader(messages, max_output))["usage"]
        if month := next(months, None):
            wanted = read_month(month)[0]
            return {"message": wanted, "finish_reason": "tool_calls", "usage": usage}
        final: ChatMessage = {"role": "assistant", "content": "第 17 个月的收入最高，389 万元。"}
        return {"message": final, "finish_reason": "stop", "usage": usage}

    async def writer(messages: list[ChatMessage], max_output: int) -> Choice:
        usage = (await plain(messages, max_output))["usage"]
        text = await pretend_summary(messages[-1]["content"] or "")
        summary: ChatMessage = {"role": "assistant", "content": text}
        return {"message": summary, "finish_reason": "stop", "usage": usage}

    return agent_model, writer


def show(title: str, run: Run) -> None:
    rows = [row for row in run.ledger if row.kind == "model"]
    written = [row for row in rows if row.label == "写摘要"]
    print(f"{title}：{run.status}，历史 {len(run.messages)} 条，", end="")
    print(find_problem(run.messages) or "合法")
    print(f"  请求模型 {len(rows)} 次，其中写摘要 {len(written)} 次，", end="")
    print(f"占用 {sum(map(charged, rows))} 微元，最后一次预留 {rows[-1].reserved}")


# region connect
async def main(base_url: str) -> None:
    question, limits, store = "找出两年里收入最高的月份。", Limits(steps=40), Store()
    desk = ReportDesk(store)

    model, _ = scripted(base_url)
    run = start_run(question, [SYSTEM])
    await run_agent(run, model, desk, limits, definitions=tool_definitions)
    show("不压缩", run)

    model, writer = scripted(base_url)
    run = start_run(question, [SYSTEM])
    few = replace(limits, steps=12)
    first = Compressor(writer, few, store)
    await run_agent(run, model, desk, few, definitions=tool_definitions, prepare=first)
    show("压缩，只许 12 步", run)

    # 假设进程重启过：新建一个 Compressor，它从 run.messages 重新读入
    again = Compressor(writer, limits, store)
    await run_agent(run, model, desk, limits, definitions=tool_definitions, prepare=again)
    show("放宽步数接着跑", run)


# endregion connect


if __name__ == "__main__":
    with start_mock_llm() as mock:
        asyncio.run(main(mock.base_url))
