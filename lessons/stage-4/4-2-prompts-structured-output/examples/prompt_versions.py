"""同一个任务的两版指令。before 是常见的第一版，after 就是参考答案里的 INSTRUCTIONS。"""

from use_solution import ticket_router

# region before
BEFORE = "你是专业的客服助手，请认真把工单分成 billing、access 或 other，并给出 evidence。"
# endregion before

if __name__ == "__main__":
    print(f"改前：{len(BEFORE)} 个字\n{BEFORE}\n")
    print(f"改后：{len(ticket_router.INSTRUCTIONS)} 个字\n{ticket_router.INSTRUCTIONS}")
