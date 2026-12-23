"""三幕：模型自己激活，读参考资料，用户点名激活。检查参考答案或学习者写的代码。"""

import importlib
import logging
import os
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

LESSON_DIR = Path(__file__).resolve().parent


def main() -> None:
    base_url = os.environ.get("LLM_BASE_URL", "")
    if os.environ.get("LESSON_MOCK_LLM") != "1" or urlsplit(base_url).hostname != "127.0.0.1":
        raise SystemExit("本示例只连接课程命令启动的本地模拟模型。请运行 pnpm lesson demo 4.10。")
    target = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution")
    sys.path[:0] = [str(target), str(LESSON_DIR / "examples")]
    names = ("chat", "agent", "history", "skill_catalog", "skill_session", "stand_in")
    chat, agent, history, catalog, skills, stand_in = map(importlib.import_module, names)
    logging.basicConfig(level=logging.WARNING, format="  日志：%(message)s", stream=sys.stdout)

    # region talk
    def talk(session: Any, text: str, past: Any = ()) -> Any:
        print(f"用户：{text}")
        try:
            prompt = session.user_message(text)
        except ValueError as error:
            print(f"  没有发出去：{error}\n")
            return None
        model = stand_in.stand_in(
            chat.chat_model(base_url, definitions=session.definitions), session.definitions
        )
        result = agent.run_agent(
            prompt,
            lambda messages: model(session.restore(messages)),
            history=past or [skills.SYSTEM],
            execute=session.execute,
        )
        history.print_history(result.messages, start=len(past) or 1)
        code = f"，错误码 {result.error.code}" if result.error else ""
        print(f"  结束：{result.status}，请求了 {result.steps} 次模型{code}\n")
        return result

    # endregion talk

    entries = catalog.collect([catalog.Source("用户", target / "skills", trusted=True)])
    session = skills.SkillSession(entries)
    print("第 1 幕　模型自己激活")
    first = talk(session, "去海州出差，餐费一天最多报多少？")
    print("第 2 幕　接着问，条件齐了，读参考资料")
    talk(session, "主办方不包餐。", first.messages if first else ())
    print("第 3 幕　新的对话，用户点名激活")
    session = skills.SkillSession(entries)
    talk(session, "/travel-helpdesk 在海州出差，主办方包餐，还能报餐费吗？")


if __name__ == "__main__":
    main()
