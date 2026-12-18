# region chain
class ToolError(Exception):
    pass


def parse(value: str, *, hide_context: bool = False) -> int:
    try:
        return int(value)
    except ValueError as cause:
        error = ToolError("工具参数无效")
        error.add_note("字段 count")
        if hide_context:
            raise error from None
        raise error from cause


for hide_context in (False, True):
    try:
        parse("many", hide_context=hide_context)
    except ToolError as error:
        print("cause：", type(error.__cause__).__name__)
        print("context：", type(error.__context__).__name__)
        print("省略默认显示的上下文：", error.__suppress_context__)
        print("附注：", getattr(error, "__notes__", []))
# endregion chain


# region group
try:
    try:
        raise ExceptionGroup("批次失败", [ValueError("A"), OSError("B"), ValueError("C")])
    except* ValueError as group:
        print("已处理参数问题：", [str(error) for error in group.exceptions])
except* OSError as group:
    print("向外层继续抛出服务问题：", [str(error) for error in group.exceptions])
# endregion group
