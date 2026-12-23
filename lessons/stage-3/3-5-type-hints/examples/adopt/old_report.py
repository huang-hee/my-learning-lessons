"""旧模块：一个标注都没有，里面还藏着一个真正的错误。"""


def total(rows):
    return sum(row["tokens"] for row in rows)


def headline(rows):
    return "共 " + len(rows) + " 次调用"
