# region deps-imports
from typing import Annotated, cast

from fastapi import Depends, Request
from session_repository import SessionRepository
from session_service import SessionService

# endregion deps-imports


# region repository
async def get_repository(request: Request) -> SessionRepository:
    return cast(SessionRepository, request.app.state.repository)


Repository = Annotated[SessionRepository, Depends(get_repository)]


async def get_service(request: Request, repository: Repository) -> SessionService:
    return SessionService(repository, request.app.state.now, request.app.state.new_id)


Sessions = Annotated[SessionService, Depends(get_service)]
# endregion repository


# region owner
async def get_owner(request: Request) -> str:
    owner = request.state.owner_id
    if not isinstance(owner, str):
        raise TypeError("缺少经过鉴权的用户编号")
    return owner


Owner = Annotated[str, Depends(get_owner)]
# endregion owner
