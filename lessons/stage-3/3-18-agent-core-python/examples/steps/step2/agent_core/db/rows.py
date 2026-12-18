import sqlite3


def text(row: sqlite3.Row, column: str) -> str:
    """数据库读出的字段在类型检查器眼里是 Any，逐字段按期望的类型取出，类型不对时立即报错，
    而不是把错误的值带到后面、也不让 Any 悄悄绕过类型检查。"""
    value = row[column]
    if not isinstance(value, str):
        raise TypeError(f"字段 {column} 应为字符串")
    return value


def nullable_text(row: sqlite3.Row, column: str) -> str | None:
    return None if row[column] is None else text(row, column)


def integer(row: sqlite3.Row, column: str) -> int:
    value = row[column]
    # bool 是 int 的子类，isinstance(True, int) 为真；SQLite 读出来不会是 bool，这里只是不给它留口子
    if not isinstance(value, int) or isinstance(value, bool):
        raise TypeError(f"字段 {column} 应为整数")
    return value
