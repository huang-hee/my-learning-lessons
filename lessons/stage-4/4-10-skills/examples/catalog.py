"""候选目录进入模型输入时的原文，和它占的篇幅。不联网。"""

import json

from use_solution import SKILLS  # isort: skip
from skill_catalog import Source, collect
from skill_loader import load_skill, read_reference
from skill_session import SkillSession

if __name__ == "__main__":
    session = SkillSession(collect([Source("用户", SKILLS, trusted=True)]))
    # region show
    activate, _ = session.definitions()
    print(json.dumps(activate["function"], ensure_ascii=False, indent=2).replace("\\n", "\n    "))

    skills = [load_skill(card) for card in session.listed]
    texts = [
        read_reference(card, file)
        for card, skill in zip(session.listed, skills, strict=True)
        for file in skill.references
    ]
    print("名称和描述：", sum(len(card.name + card.description) for card in session.listed), "字")
    print("全部正文：", sum(len(skill.instructions) for skill in skills), "字")
    print("全部资料：", sum(map(len, texts)), "字")
    # endregion show
