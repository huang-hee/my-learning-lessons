"""几份有毛病的 Skill 放在一起，看默认模式和严格模式各怎么处理。不联网。"""

import tempfile
from pathlib import Path

import use_solution  # noqa: F401
from skill_loader import discover

# region broken
ONLY_USER = "disable-model-invocation: true"
HEADERS = {
    "colon": "name: colon\ndescription: 使用场景: 用户问报销",
    "ends-with-colon": f"name: ends-with-colon\ndescription: 发布。步骤如下:\n{ONLY_USER}",
    "renamed": "name: old-name\ndescription: 查费用。",
    "swallowed": f'name: swallowed\ndescription: "发布。\n{ONLY_USER}"\nlicense: 说明: MIT',
    "nested": f"name: nested\ndescription: {'[' * 5000}",
    "no-description": "name: no-description",
}
# endregion broken

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        for name, header in HEADERS.items():
            (root / name).mkdir()
            (root / name / "SKILL.md").write_text(f"---\n{header}\n---\n正文", encoding="utf-8")
        for strict, title in ((False, "默认"), (True, "严格")):
            scan = discover(root, strict=strict)
            print(title)
            for card in scan.cards:
                kept = "，只能点名" if ONLY_USER.split(":")[0] in card.extra else ""
                print(
                    f"  能用{kept}　{card.name}：{card.description}（{'；'.join(card.warnings)}）"
                )
            for name, reason in scan.problems.items():
                print(f"  跳过　{name}：{reason}")
