from agent_core.web.errors import ApiError


def unfinished(step: int, where: str) -> ApiError:
    """未完成的练习函数在 HTTP 响应里指明下一步和位置。"""
    return ApiError(501, "not_implemented", f"第 {step} 步还没完成：实现 {where}")
