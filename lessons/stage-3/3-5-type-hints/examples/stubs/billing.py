"""没有标注的旧代码，旁边的 billing.pyi 补上了类型。"""


def price(tokens, rate=0.5):
    return tokens * rate / 1000
