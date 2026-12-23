"""激活之后，模型收到的消息原文：模型自己激活，和用户点名。请求本机的模拟模型。"""

import json

from use_solution import SKILLS  # isort: skip
from agent import run_agent
from chat import ChatMessage, chat_model
from lesson_kit import start_mock_llm
from skill_catalog import Source, collect
from skill_session import SYSTEM, SkillSession
from stand_in import stand_in


def show(message: ChatMessage) -> None:
    text = json.dumps(message, ensure_ascii=False, indent=2).replace("\\\\n", "\\n")
    print(text if len(text) < 420 else f"{text[:200]}\n    ……\n{text[-190:]}")


if __name__ == "__main__":
    with start_mock_llm() as mock:
        # region activation
        entries = collect([Source("用户", SKILLS, trusted=True)])
        session = SkillSession(entries)
        ask = chat_model(mock.base_url, definitions=session.definitions)
        result = run_agent(
            session.user_message("去海州出差，餐费一天最多报多少？"),
            stand_in(ask, session.definitions),
            history=[SYSTEM],
            execute=session.execute,
        )
        print("模型自己激活，多出两条消息：")
        show(result.messages[2])
        show(result.messages[3])

        print("用户点名，只有一条消息：")
        print(SkillSession(entries).user_message("/travel-helpdesk 餐费最多报多少？"))
        # endregion activation
