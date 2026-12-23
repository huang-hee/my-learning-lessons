"""修复一次多花多少钱。token 数用 4.1 的教学估算（一个码点算一个），单价也是教学单价。"""

from decimal import Decimal

from use_solution import ticket_router

TICKET = "更换了手机号，验证码收不到，无法登录。"
BAD = '{"category":"password","evidence":"验证码收不到"}'
GOOD = '{"category":"access","evidence":"验证码收不到"}'


# region cost
def cost(input_tokens: int, output_tokens: int) -> Decimal:
    return Decimal(input_tokens * 2 + output_tokens * 8) / 1_000_000


def main() -> None:
    replies = iter((BAD, GOOD))
    total = Decimal(0)

    def send(request: dict) -> object:
        nonlocal total
        reply = next(replies)
        input_tokens = sum(len(message["content"]) for message in request["messages"])
        spent = cost(input_tokens, len(reply))
        total += spent
        count = len(request["messages"])
        print(f"{count} 条消息：输入 {input_tokens}，输出 {len(reply)}，{spent:.6f} 元")
        return ticket_router.ModelReply(text=reply, finish_reason="stop")

    ticket_router.classify(TICKET, send)
    print(f"合计 {total:.6f} 元")


# endregion cost


if __name__ == "__main__":
    main()
