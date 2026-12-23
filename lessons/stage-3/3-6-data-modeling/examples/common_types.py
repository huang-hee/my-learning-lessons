# region models
from datetime import datetime
from decimal import Decimal
from enum import Enum
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ValidationError


class RunStatus(Enum):
    RUNNING = "running"
    FAILED = "failed"


class Run(BaseModel):
    id: UUID
    status: RunStatus
    started_at: AwareDatetime
    cost: Decimal


# endregion models


# region probe
run = Run.model_validate_json(
    """
    {
      "id": "0b8f6f0e-6c0f-4a53-9d5e-1a2b3c4d5e6f",
      "status": "running",
      "started_at": "2026-03-05T16:00:00+08:00",
      "cost": "0.10"
    }
    """
)
for name, value in run:
    print(f"{name}：{value!r}")
print(run.model_dump_json(indent=2))
print("0.1 + 0.2：", 0.1 + 0.2, Decimal("0.1") + Decimal("0.2"))
# endregion probe


# region rejected
for patch in (
    {"id": "run_1"},
    {"status": "paused"},
    {"started_at": "2026-03-05T16:00:00"},
):
    try:
        Run.model_validate({**run.model_dump(), **patch})
    except ValidationError as error:
        print(patch, "：", error.errors()[0]["msg"])
# endregion rejected


# region naive
class Loose(BaseModel):
    at: datetime


loose = Loose.model_validate({"at": "2026-03-05T16:00:00"})
print("没有时区：", loose.at.tzinfo)
try:
    print(loose.at < run.started_at)
except TypeError as type_error:
    print("TypeError:", type_error)
# endregion naive
