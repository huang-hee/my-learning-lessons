"""第一眼：一个 Python 文件长什么样。运行：uv run python examples/first_look.py"""

# region tour
import json  # 导入标准库的 json 模块，用的时候写 json.dumps

LIMIT = 2  # 没有 const：全大写只是「别改它」的约定


def summarize(messages: list[dict[str, str]], limit: int = LIMIT) -> str:
    """用一行文字概括用户说了什么。"""
    if len(messages) == 0:
        return "（空会话）"
    asked = [m["content"] for m in messages if m["role"] == "user"]  # 列表推导式
    shown = "、".join(asked[:limit])  # 切片：取前 limit 个
    rest = len(asked) - limit
    suffix = f"，还有 {rest} 条" if rest > 0 else ""  # 条件表达式和 f-string
    return f"用户问了：{shown}{suffix}"


for count in range(1, 4):  # range(1, 4) 依次是 1、2、3
    sample = [{"role": "user", "content": f"问题{i}"} for i in range(count)]
    print(count, summarize(sample), json.dumps(sample[-1], ensure_ascii=False))
# endregion tour
