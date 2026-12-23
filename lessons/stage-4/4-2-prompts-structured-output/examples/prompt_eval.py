"""改提示词前后跑同一组带标签的工单。两份回复是手写的样本，用来演示怎么比，不是真实模型的结果。"""

from collections.abc import Mapping

# region cases
LABELED = {
    "账单里多了一笔 30 元。": "billing",
    "验证码一直收不到。": "access",
    "能不能导出 Excel？": "other",
    "登录后发现被扣了两次钱。": "billing",
    "充值页提示没有权限。": "access",
    "你好，在吗？": "other",
}
BEFORE = ("billing", "access", "access", "access", "access", "other")
AFTER = ("billing", "access", "other", "billing", "billing", "other")
# endregion cases


# region compare
def compare(labels: Mapping[str, str], before: tuple[str, ...], after: tuple[str, ...]) -> None:
    rows = list(zip(labels.items(), before, after, strict=True))
    print(f"改前对 {sum(old == want for (_, want), old, _ in rows)}/{len(rows)}")
    print(f"改后对 {sum(new == want for (_, want), _, new in rows)}/{len(rows)}")
    for (ticket, want), old, new in rows:
        if old == want and new != want:
            print(f"  改坏了：{ticket} 应为 {want}，现在是 {new}")
        elif old != want and new == want:
            print(f"  改好了：{ticket} {old} → {new}")


# endregion compare


if __name__ == "__main__":
    compare(LABELED, BEFORE, AFTER)
