"""本地剧本与虚构制度，演示使用的两个替身。"""

from support import Answer, Lookup, ToolUnavailable


# #region fake
def scripted_model(request: str, observation: str | None) -> Lookup | Answer:
    if request == "你好":
        return Answer("你好，我可以帮你查差旅制度。")
    if request == "持续查询":
        return Lookup("TR-07")
    if observation is None:
        return Lookup("TR-07")
    return Answer(f"制度说明：{observation}")


def sample_tool(code: str) -> str:
    if code == "TR-07":
        return "住宿限额为每晚 450 元。"
    raise ToolUnavailable(f"无法读取制度 {code}")


def unavailable_tool(code: str) -> str:
    raise ToolUnavailable(f"无法读取制度 {code}")


# #endregion fake
