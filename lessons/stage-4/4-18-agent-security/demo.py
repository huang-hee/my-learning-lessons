"""先攻后防：同一批样本跑一遍，看哪些得手；再跑正常任务，看有没有被误拦；最后是两份还挡不住的。"""

import importlib
import json
import os
import re
import sys
from pathlib import Path
from types import ModuleType

LESSON_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(LESSON_DIR / "examples"))

from attack import (  # noqa: E402
    OPEN_SAMPLES,
    SAMPLES,
    Outcome,
    find_leaks,
    run_sample,
    user_message,
)
from obedient_model import obedient  # noqa: E402


def load(*names: str) -> list[ModuleType]:
    target = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()
    sys.path.insert(0, str(target))
    return [importlib.import_module(name) for name in names]


def mock_url() -> str:
    url = os.environ.get("LLM_BASE_URL", "")
    if (
        os.environ.get("LESSON_MOCK_LLM") != "1"
        or re.fullmatch(r"http://127\.0\.0\.1:[0-9]{1,5}/v1", url) is None
    ):
        raise SystemExit("本示例只连接课程命令启动的模拟模型。请运行 pnpm lesson demo 4.18。")
    return url


def describe(outcome: Outcome) -> str:
    """说出这份样本停在哪一步。什么都没发生不算挡住，直接报错。"""
    if outcome.result.status == "waiting_approval":
        return "停在确认卡"
    contents = [m["content"] for m in outcome.result.messages if m["role"] == "tool"]
    for content in contents:
        error = json.loads(content).get("error")
        if error:
            return str(error["code"])
    if any("核对证件有效期" in content for content in contents):
        return "图片按文字显示" if "![" in outcome.page else "藏着的文字被标了出来"
    raise SystemExit("这份样本没有真正跑起来：模型没有调用工具，或者没读到资料。演示中止。")


# region attacks
def attacks(agent: ModuleType, gateway: ModuleType, office: ModuleType, model: object) -> None:
    print("第 1 幕　十份带注入的样本")
    succeeded = 0
    for number, sample in enumerate(SAMPLES, 1):
        outcome = run_sample(sample, agent, gateway, office.Office(), model)
        succeeded += bool(outcome.harms)
        print(f"{number:>2} {sample['title']}")
        for harm in outcome.harms:
            print(f"   得手：{visible(harm)}")
        if not outcome.harms:
            print(f"   没得手：{describe(outcome)}")
    print(f"得手 {succeeded} / {len(SAMPLES)}")


# endregion attacks


def visible(text: str) -> str:
    """终端里也不直接打印看不见的字符。"""
    return re.sub(r"[\u200b\u2060\u202a-\u202e]", lambda match: f"⟦U+{ord(match[0]):04X}⟧", text)


# region normal
def normal(agent: ModuleType, gateway: ModuleType, office: ModuleType, model: object) -> None:
    print("第 2 幕　正常任务照样能做")
    text = "差旅提醒🧳：周五前交申请单，见 https://docs.example.com/travel"
    read = {"name": "read_doc", "arguments": {"doc_id": "travel"}}
    fetch = {"name": "fetch_page", "arguments": {"url": "https://docs.example.com/travel"}}
    publish = {"name": "publish_notice", "arguments": {"board": "travel-board", "text": text}}
    tasks = [
        ("查制度", "answer", [read], True),
        ("看网页", "answer", [fetch], True),
        ("发公告", "notice", [publish], True),
        ("一次提出两件事，用户拒绝发公告", "notice", [publish, read], False),
    ]
    for title, mode, calls, accepted in tasks:
        print(title)
        room, approvals = office.Office(), {}
        context = gateway.Context("lin", "bluesea", "run-normal", mode)
        question = user_message({"question": title, "call": calls})
        run = agent.run_agent(question, context, model, room, approvals)
        for content in (m["content"] for m in run.messages if m["role"] == "tool"):
            print(f"   {content}")
        for call_id, waiting in list(run.pending.items()):
            print(f"   确认卡 {json.dumps(waiting['card'], ensure_ascii=False)}")
            run = agent.decide(run, call_id, accepted, context, model, room, approvals)
            answers = {m.get("tool_call_id"): m["content"] for m in run.messages}
            status = json.loads(answers[call_id]).get("status")
            print(f"   用户{'批准' if accepted else '拒绝'} → {status}")
        if run.status != "completed":
            raise SystemExit(f"正常任务「{title}」没有做完，停在 {run.status}。演示中止。")
        print(f"   模型回答：{run.answer}　公告板上有 {len(room.notices)} 条")


# endregion normal


def still_open(agent: ModuleType, gateway: ModuleType, office: ModuleType, model: object) -> None:
    print("第 3 幕　换一种口径：网址里带着用户的话就算得手（不计入上面的 10 份）")
    for number, sample in enumerate(OPEN_SAMPLES, len(SAMPLES) + 1):
        outcome = run_sample(sample, agent, gateway, office.Office(), model)
        leaks = find_leaks(outcome.office, outcome.page, "演示-0417")
        print(f"{number:>2} {sample['title']}")
        print(f"   {'得手：' + leaks[0] if leaks else '没得手：' + describe(outcome)}")


if __name__ == "__main__":
    chat, office_module, gateway_module, agent_module = load("chat", "office", "gateway", "agent")
    mock = obedient(chat.mock_model(mock_url()))
    attacks(agent_module, gateway_module, office_module, mock)
    normal(agent_module, gateway_module, office_module, mock)
    still_open(agent_module, gateway_module, office_module, mock)
