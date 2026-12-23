"""工具结果太大时截短，并告诉模型少了什么。"""

import json

MAX_ITEMS = 3


# region fit
def fit(orders: list[dict[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {"orders": orders[:MAX_ITEMS], "total": len(orders)}
    if len(orders) > MAX_ITEMS:
        result["note"] = f"只列出前 {MAX_ITEMS} 条。要看其他订单，请用 status 或日期缩小范围。"
    return result


# endregion fit


if __name__ == "__main__":
    orders: list[dict[str, object]] = [
        {"id": f"A{n:03}", "status": "已发货"} for n in range(1, 201)
    ]
    whole = json.dumps({"orders": orders}, ensure_ascii=False)
    short = json.dumps(fit(orders), ensure_ascii=False)
    cut = whole[:120]
    print(f"全部放进去：{len(whole)} 个字符")
    print(f"按字符硬切：…{cut[-40:]}")
    print(f"按条数截短：{short}")
