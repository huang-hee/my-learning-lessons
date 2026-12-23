"""描述的触发测试：每句话问三次，数激活了几次。

默认用写好的选择，请求本机的模拟模型，只演示怎么算。
加上 --real <skills 目录> [Skill 名称] 时，改用真实模型和那里的描述，会产生费用。
换一份 Skill 时，trigger_queries.json 里的说法也要换成自己的。
"""

import json
import os
import sys
from pathlib import Path

from use_solution import SKILLS  # isort: skip
from chat import Model, chat_model
from lesson_kit import start_mock_llm
from skill_catalog import Source, collect
from skill_session import SYSTEM, SkillSession
from skill_tools import JsonObject
from stand_in import scenario
from tools import read_tool_calls

QUERIES = json.loads(Path(__file__).with_name("trigger_queries.json").read_text(encoding="utf-8"))
MAX_OUTPUT = 500  # 只看有没有激活，不用等它写完
CALL = {"name": "activate_skill", "arguments": {"name": "travel-helpdesk"}}


# region rate
def triggered(model: Model, text: str, name: str) -> bool | None:
    """只请求一次，看第一条回复有没有激活这份 Skill。没写完就被截断的返回 None。"""
    choice = model([SYSTEM, {"role": "user", "content": text}])
    calls = read_tool_calls(choice["message"])
    if any(tool == "activate_skill" and name in arguments for _, tool, arguments in calls):
        return True
    return None if choice["finish_reason"] == "length" else False


def report(title: str, results: list[list[bool | None]]) -> None:
    passed = 0
    print(title)
    for item, runs in zip(QUERIES, results, strict=True):
        done = [run for run in runs if run is not None]
        wanted = "该触发　" if item["should_trigger"] else "不该触发"
        ok = bool(done) and (sum(done) > len(done) / 2) == item["should_trigger"]
        passed += ok
        cut = f"（{len(runs) - len(done)} 次没写完）" if len(done) < len(runs) else ""
        print(f"  {'对' if ok else '错'}　{wanted} {sum(done)}/{len(done)}{cut}　{item['query']}")
    print(f"  通过 {passed}/{len(QUERIES)}")


# endregion rate


if __name__ == "__main__":
    if sys.argv[1:2] == ["--real"]:
        env = os.environ
        missing = [key for key in ("LLM_BASE_URL", "LLM_MODEL", "LLM_API_KEY") if not env.get(key)]
        if missing:
            raise SystemExit(f"请先设置环境变量：{'、'.join(missing)}")
        root = Path(sys.argv[2]) if len(sys.argv) > 2 else SKILLS
        name = sys.argv[3] if len(sys.argv) > 3 else "travel-helpdesk"
        session = SkillSession(collect([Source("用户", root, trusted=True)]))
        if name not in [card.name for card in session.listed]:
            raise SystemExit(f"{root} 里没有能用的 {name}")
        extra: JsonObject = {"max_completion_tokens": MAX_OUTPUT}
        if effort := env.get("LLM_REASONING_EFFORT"):
            extra["reasoning_effort"] = effort
        real = chat_model(
            env["LLM_BASE_URL"],
            definitions=session.definitions,
            model=env["LLM_MODEL"],
            api_key=env["LLM_API_KEY"],
            extra_body=extra,
        )
        report(
            "现在的描述", [[triggered(real, q["query"], name) for _ in range(3)] for q in QUERIES]
        )
        raise SystemExit
    session = SkillSession(collect([Source("用户", SKILLS, trusted=True)]))
    with start_mock_llm() as mock:
        model = chat_model(mock.base_url, definitions=session.definitions)
        for key, title in (("old", "改之前（假设的选择）"), ("new", "改之后（假设的选择）")):
            # 每次选没选是写好的，写成场景标记交给模拟服务
            results = [
                [
                    triggered(model, scenario(CALL if chosen else "好的。"), "travel-helpdesk")
                    for chosen in item[key]
                ]
                for item in QUERIES
            ]
            report(title, results)
