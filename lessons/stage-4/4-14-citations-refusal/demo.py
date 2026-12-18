"""用可重复的本地草稿演示回答与拒答。"""

import importlib
import os
import sys
from pathlib import Path
from types import ModuleType

LESSON_DIR = Path(__file__).resolve().parent


def load_policy() -> ModuleType:
    target = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()
    sys.path.insert(0, str(target))
    try:
        return importlib.import_module("citation_policy")
    finally:
        sys.path.remove(str(target))


def show(label: str, result: dict[str, object]) -> None:
    print(label)
    print("状态", result["status"], "原因", result["reason"])
    citations = result["citations"]
    if isinstance(citations, list):
        for number, citation in enumerate(citations, 1):
            print(
                f"[{number}] {citation['quote']}｜{citation['title']} "
                f"{citation['version']} / {citation['section']} "
                f"[{citation['start']}, {citation['end']})"
            )


def main() -> None:
    policy = load_policy()

    # region source
    lodging = "住宿每晚最高报销 650 元。"
    deadline = "出差结束后 15 个自然日内提交报销。"
    main_text = f"📋 差旅制度\n## 住宿标准\n{lodging}\n## 报销期限\n{deadline}"
    old_text = "住宿每晚最高报销 500 元。"
    documents = {
        ("travel/expense-policy", "v2"): policy.Document("差旅报销制度", main_text),
        ("travel/expense-policy", "v1"): policy.Document("差旅报销制度", old_text),
    }

    start = main_text.index(lodging)
    hits = {
        "p1": policy.Passage(
            "lodging", "travel/expense-policy", "v2", "住宿标准", start, start + len(lodging)
        ),
        "p2": policy.Passage(
            "deadline",
            "travel/expense-policy",
            "v2",
            "报销期限",
            main_text.index(deadline),
            len(main_text),
        ),
    }
    # endregion source

    # region draft
    claim = policy.Claim("lodging", "p1", lodging)
    deadline_claim = policy.Claim("deadline", "p2", deadline)
    show(
        "第 1 幕　住宿和报销期限，各有出处",
        policy.answer_question(["lodging", "deadline"], documents, hits, [claim, deadline_claim]),
    )
    show("第 2 幕　资料缺少出租车规定", policy.answer_question(["taxi"], documents, hits, []))
    # endregion draft

    wrong = policy.Claim("lodging", "p1", "住宿每晚最高报销 850 元。")
    show("第 3 幕　草稿篡改了金额", policy.answer_question(["lodging"], documents, hits, [wrong]))

    both_versions = {
        **hits,
        "p3": policy.Passage(
            "lodging", "travel/expense-policy", "v1", "住宿标准", 0, len(old_text)
        ),
    }
    show(
        "第 4 幕　两版都进入候选，尚未确认适用版本",
        policy.answer_question(["lodging"], documents, both_versions, [claim]),
    )


if __name__ == "__main__":
    main()
