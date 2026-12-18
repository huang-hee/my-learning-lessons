from typing import Annotated

from fastapi import Depends, Request

from agent_core.app import Core


def get_core(request: Request) -> Core:
    core = request.app.state.core
    # app.state 上的属性在类型检查器眼里是 Any，确认一下类型，免得 Any 一路传开
    if not isinstance(core, Core):
        raise TypeError("app.state.core 没有设置")
    return core


def get_owner(request: Request) -> str:
    """AuthMiddleware 已经验过密钥；走到这里却没有身份，说明路由没挂在 /v1/ 下面。"""
    owner = request.state.owner
    if not isinstance(owner, str):
        raise TypeError("请求没有经过鉴权")
    return owner


CoreDep = Annotated[Core, Depends(get_core)]
"""处理函数的参数写成 core: CoreDep，FastAPI 会调用 get_core 把应用的依赖传进来。"""

Owner = Annotated[str, Depends(get_owner)]
"""调用方身份：API Key 的哈希。"""
