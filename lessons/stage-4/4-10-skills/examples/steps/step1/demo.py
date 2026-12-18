"""按预设的离线选择演示加载顺序。"""

from pathlib import Path

from skill_loader import activate, discover, read_reference

ROOT = Path(__file__).resolve().parent / "skills"


# region show-scene
def show_scene(question: str, selected: str | None, reference: str | None = None) -> None:
    print(f"问题：{question}")
    cards = discover(ROOT)
    for card in cards:
        print(f"候选 {card.name}：{card.description}")
    if selected is None or selected not in {card.name for card in cards}:
        print("没有选中候选，结束加载")
        return

    body = activate(ROOT, selected)
    if not body:
        print("没有取得操作说明")
        return
    print(f"加载说明：{body.splitlines()[0]}")
    if reference is None:
        print("还需确认餐费是否已由主办方承担，本次未请求参考资料")
        return

    content = read_reference(ROOT, selected, reference)
    print(f"加载资料：references/{reference}")
    print(content, end="")


# endregion show-scene


# region scenes
def main() -> None:
    print("① 提交报销单不属于候选 Skill 的工作")
    show_scene("帮我提交差旅报销单", None)

    print("\n② 先按操作说明向用户确认条件")
    show_scene("在海州出差，一天最多报多少餐费？", "travel-helpdesk")

    print("\n③ 确认条件后，按需读取政策")
    try:
        show_scene(
            "在海州出差，主办方不包餐，一天最多报多少？", "travel-helpdesk", "travel-policy.md"
        )
    except ValueError as error:
        print(f"没有取得参考资料：{error}")

    print("\n④ 限制参考资料的读取范围")
    try:
        read_reference(ROOT, "travel-helpdesk", "../SKILL.md")
    except ValueError as error:
        print(f"拒绝读取：{error}")


if __name__ == "__main__":
    main()


# endregion scenes
