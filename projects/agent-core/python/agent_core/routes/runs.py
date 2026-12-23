from fastapi import APIRouter, Request
from starlette.responses import JSONResponse

from agent_core.services.approve_tool_call import ApprovalBody, approve_tool_call
from agent_core.services.cancel_run import cancel_run
from agent_core.services.create_run import CreateRunBody, create_run
from agent_core.services.idempotency import IdempotencyKey
from agent_core.store.runs import find_run
from agent_core.store.tool_calls import find_tool_call
from agent_core.web.deps import CoreDep, Owner
from agent_core.web.errors import not_found
from agent_core.web.json_body import read_json_body
from agent_core.web.serialize import run_json

# 路由只负责 HTTP：读参数、调用业务函数、写响应。业务规则都在 services/ 里。
#
# 处理函数都写成 async def：它们直接在事件循环的线程里执行，和执行器共用同一个数据库连接。
# 写成 def 的话，FastAPI 会把它放进线程池，从别的线程用这个连接（sqlite3 会直接报错）。
router = APIRouter()


@router.post("/runs")
async def post_run(
    request: Request, core: CoreDep, owner: Owner, idempotency_key: IdempotencyKey = None
) -> JSONResponse:
    body = await read_json_body(request, CreateRunBody)
    result = create_run(core, owner, body, idempotency_key)
    return JSONResponse({"run": run_json(result.run)}, status_code=201 if result.created else 200)


@router.get("/runs/{run_id}")
async def get_run_by_id(run_id: str, core: CoreDep, owner: Owner) -> JSONResponse:
    run = find_run(core.db, run_id, owner)
    if run is None:
        raise not_found("任务")
    return JSONResponse({"run": run_json(run)})


@router.post("/runs/{run_id}/cancel")
async def post_cancel(run_id: str, core: CoreDep, owner: Owner) -> JSONResponse:
    return JSONResponse({"run": run_json(cancel_run(core, owner, run_id))})


@router.post("/runs/{run_id}/approvals/{call_id}")
async def post_approval(
    run_id: str, call_id: str, request: Request, core: CoreDep, owner: Owner
) -> JSONResponse:
    # 先确认任务和工具调用都存在、且属于调用方，再读请求体：
    # 规格要求不存在时一律 404，不管请求体是否合法
    if find_run(core.db, run_id, owner) is None:
        raise not_found("任务")
    if find_tool_call(core.db, run_id, call_id) is None:
        raise not_found("工具调用")
    body = await read_json_body(request, ApprovalBody)
    run = approve_tool_call(core, owner, run_id, call_id, body)
    return JSONResponse({"run": run_json(run)})
