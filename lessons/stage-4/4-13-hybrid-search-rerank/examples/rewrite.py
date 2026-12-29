"""追问先补全再检索。模型的回答是写好的，示例不调用真模型。"""

from collections.abc import Callable, Sequence

import use_lesson  # noqa: F401

import retrieval
from corpus import CHUNKS, QUESTIONS, OfflineReranker
from pipeline import search

type Message = dict[str, str]

HISTORY = [
    {"role": "user", "content": "出差住宿怎么报销？"},
    {"role": "assistant", "content": "住宿凭发票和入住明细报销，每晚有最高限额。"},
]


# region rewrite
INSTRUCTIONS = """把用户的最后一句话改写成一个不看上文也能懂的问题，用来检索公司制度。
只补全省略和指代，不回答问题，不添加对话里没有的条件。原话已经完整就原样返回。
只输出改写后的一句话。"""


def standalone(
    history: Sequence[Message], question: str, ask: Callable[[list[Message]], str]
) -> str:
    dialogue = "\n".join(f"{item['role']}：{item['content']}" for item in history[-6:])
    content = f"<对话>\n{dialogue}\n</对话>\n<最后一句>\n{question}\n</最后一句>"
    answer = ask(
        [{"role": "system", "content": INSTRUCTIONS}, {"role": "user", "content": content}]
    )
    return answer.strip() or question


# endregion rewrite


def scripted(messages: list[Message]) -> str:
    """代替模型：固定返回这一句。"""
    return QUESTIONS["q26"].text


def main() -> None:
    before = QUESTIONS["q25"].text
    after = standalone(HISTORY, before, scripted)
    model = OfflineReranker()
    for question_id, text in (("q25", before), ("q26", after)):
        print(text)
        for stage, ranking in search(retrieval, question_id, model).items():
            names = "，".join(CHUNKS[chunk_id].section for chunk_id in ranking[:3])
            print(f"  {stage}：{names or '（没有结果）'}")


if __name__ == "__main__":
    main()
